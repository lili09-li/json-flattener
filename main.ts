// Nested JSON flattener to dotted CSV, optimized for CPU time.
//
// JSON.parse does the decoding. The walk keeps a tree of the key paths seen
// so far: each node caches its children's map, its full dotted name and its
// column index, so a repeated shape costs one short-key lookup per field
// instead of building and hashing the whole dotted name again. A dotted key
// and the same nested path still share one column, because a leaf node's
// index is resolved through the global name table the first time it is seen.
// Cells are stored already CSV-escaped. Output is assembled in pieces: a
// sparse table (many columns, few cells per row) is written with comma runs
// between its sorted cells, a dense one by filling a row array and joining.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const name = readdirSync(inDir)[0];
const rows = JSON.parse(readFileSync(inDir + "/" + name, "utf8"));

const NEEDS_QUOTE = /[",\n\r]/;
function field(s) {
  return NEEDS_QUOTE.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const colIndex = Object.create(null); // column name -> first-seen index
const colNames = [];
const flatRows = []; // per row: [colIndex, csvField, colIndex, csvField, ...]
let totalCells = 0;
const root = { c: -1, k: Object.create(null), n: "" };

function walk(obj, node, out) {
  for (const key in obj) {
    const v = obj[key];
    let child = node.k[key];
    if (child === undefined) {
      child = { c: -1, k: null, n: node.n === "" ? key : node.n + "." + key };
      node.k[key] = child;
    }
    const t = typeof v;
    if (t === "object" && v !== null && !Array.isArray(v)) {
      if (child.k === null) child.k = Object.create(null);
      walk(v, child, out);
    } else {
      let idx = child.c;
      if (idx < 0) {
        idx = colIndex[child.n];
        if (idx === undefined) {
          idx = colNames.length;
          colIndex[child.n] = idx;
          colNames.push(child.n);
        }
        child.c = idx;
      }
      out.push(
        idx,
        t === "string"
          ? field(v)
          : t === "object"
            ? v === null
              ? ""
              : field(JSON.stringify(v))
            : "" + v // number or boolean, in JSON.stringify form
      );
    }
  }
}

for (const row of rows) {
  const out = [];
  walk(row, root, out);
  totalCells += out.length >> 1;
  flatRows.push(out);
}

const sorted = colNames.slice().sort(); // default order: UTF-16 code units
const n = colNames.length;
const pos = new Int32Array(n); // first-seen index -> header position
const pieces = [];
for (let i = 0; i < n; i++) {
  pos[colIndex[sorted[i]]] = i;
  if (i) pieces.push(",");
  pieces.push(field(sorted[i]));
}
pieces.push("\n");

if (n * flatRows.length > totalCells * 4) {
  // Sparse: sort each row's few cells by header position (insertion sort)
  // and fill the gaps with cached comma runs.
  const commaCache = [","];
  for (const out of flatRows) {
    for (let i = 2; i < out.length; i += 2) {
      const ci = out[i];
      const cv = out[i + 1];
      const p = pos[ci];
      let j = i - 2;
      while (j >= 0 && pos[out[j]] > p) {
        out[j + 2] = out[j];
        out[j + 3] = out[j + 1];
        j -= 2;
      }
      out[j + 2] = ci;
      out[j + 3] = cv;
    }
    let last = 0;
    for (let i = 0; i < out.length; i += 2) {
      const p = pos[out[i]];
      const gap = p - last;
      if (gap) {
        let run = commaCache[gap];
        if (run === undefined) run = commaCache[gap] = ",".repeat(gap);
        pieces.push(run);
      }
      pieces.push(out[i + 1]);
      last = p;
    }
    const trail = n - 1 - last;
    if (trail > 0) {
      let run = commaCache[trail];
      if (run === undefined) run = commaCache[trail] = ",".repeat(trail);
      pieces.push(run);
    }
    pieces.push("\n");
  }
} else {
  const cells = new Array(n);
  for (const out of flatRows) {
    cells.fill(undefined);
    for (let i = 0; i < out.length; i += 2) cells[pos[out[i]]] = out[i + 1];
    pieces.push(cells.join(","), "\n");
  }
}

writeFileSync(outDir + "/" + name.replace(/\.in$/, ".out"), pieces.join(""));
