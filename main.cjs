"use strict";
const fs = require("fs");

const NEED_JSON_ESCAPE = /["\\\u0000-\u001f\ud800-\udfff]/;

// CSV-escape a plain string cell (or header name): quote exactly when the
// text holds a comma, a double quote, LF, or CR; double inner quotes.
function esc(s) {
  if (s.indexOf('"') >= 0) return '"' + s.replaceAll('"', '""') + '"';
  if (s.indexOf(",") >= 0 || s.indexOf("\n") >= 0 || s.indexOf("\r") >= 0) {
    return '"' + s + '"';
  }
  return s;
}

// JSON text of a string with every quote already doubled for CSV.
function serStr(s) {
  if (!NEED_JSON_ESCAPE.test(s)) return '""' + s + '""';
  return JSON.stringify(s).replaceAll('"', '""');
}

// JSON text of any value with every quote already doubled for CSV.
// Only used for short arrays, where it beats JSON.stringify + replaceAll.
function ser(v) {
  if (v === null) return "null";
  const t = typeof v;
  if (t === "number") return "" + v;
  if (t === "boolean") return v ? "true" : "false";
  if (t === "string") return serStr(v);
  if (Array.isArray(v)) {
    let s = "[";
    for (let i = 0; i < v.length; i++) {
      if (i) s += ",";
      s += ser(v[i]);
    }
    return s + "]";
  }
  let s = "{";
  let first = true;
  for (const k in v) {
    if (!first) s += ",";
    first = false;
    s += serStr(k) + ":" + ser(v[k]);
  }
  return s + "}";
}

// Array cell: compact JSON, CSV-quoted exactly when it holds , or ".
function arrayCell(v) {
  if (v.length <= 12) {
    const s = ser(v);
    return s.indexOf('"') >= 0 || s.indexOf(",") >= 0 ? '"' + s + '"' : s;
  }
  const s = JSON.stringify(v);
  if (s.indexOf('"') >= 0) return '"' + s.replaceAll('"', '""') + '"';
  if (s.indexOf(",") >= 0) return '"' + s + '"';
  return s;
}

function main() {
  const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  const files = fs.readdirSync(inDir);
  let name = files[0];
  for (let i = 0; i < files.length; i++) {
    if (files[i].endsWith(".in")) { name = files[i]; break; }
  }
  const outPath = outDir + "/" + name.slice(0, -3) + ".out";
  const data = JSON.parse(fs.readFileSync(inDir + "/" + name, "utf8"));
  const nRows = data.length;
  if (nRows === 0) {
    fs.writeFileSync(outPath, "\n");
    return;
  }

  // Flatten every row once. Columns are interned through a path trie:
  // each node caches its column id, so a repeated path costs one object
  // lookup per segment and never rebuilds the dotted string. A dotted
  // key ("a.b") and a nested path (a -> b) are different trie nodes but
  // resolve to the same column through the full-name map, checked once
  // per distinct path. Non-empty cells land in two flat arrays (column
  // id + finished cell text); rowEnds marks each row's slice. Null and
  // empty-string cells intern their column but store nothing.
  const names = [];
  const byName = Object.create(null);
  const root = { k: Object.create(null), c: -1, n: "" };
  const ids = [];
  const texts = [];
  const rowEnds = new Int32Array(nRows);

  function walk(o, node) {
    for (const key in o) {
      const v = o[key];
      let ch = node.k[key];
      if (ch === undefined) {
        ch = {
          k: Object.create(null),
          c: -1,
          n: node.n ? node.n + "." + key : key,
        };
        node.k[key] = ch;
      }
      const t = typeof v;
      if (t === "object" && v !== null && !Array.isArray(v)) {
        walk(v, ch);
        continue;
      }
      if (ch.c < 0) {
        const existing = byName[ch.n];
        if (existing === undefined) {
          ch.c = names.length;
          byName[ch.n] = ch.c;
          names.push(ch.n);
        } else {
          ch.c = existing;
        }
      }
      if (t === "string") {
        if (v) { ids.push(ch.c); texts.push(esc(v)); }
      } else if (t === "number") {
        ids.push(ch.c); texts.push("" + v);
      } else if (t === "boolean") {
        ids.push(ch.c); texts.push(v ? "true" : "false");
      } else if (v !== null) {
        ids.push(ch.c); texts.push(arrayCell(v));
      }
    }
  }

  for (let r = 0; r < nRows; r++) {
    walk(data[r], root);
    rowEnds[r] = ids.length;
  }

  const nc = names.length;
  if (nc === 0) {
    fs.writeFileSync(outPath, "\n".repeat(nRows + 1));
    return;
  }

  // Default JS sort = UTF-16 code-unit order on the full dotted name.
  const sorted = names.slice().sort();
  const pos = new Int32Array(nc);
  const header = new Array(nc);
  for (let i = 0; i < nc; i++) {
    pos[byName[sorted[i]]] = i;
    header[i] = esc(sorted[i]);
  }

  // Comma runs as slices of one big string: sparse rows are mostly
  // commas, and emitting a prebuilt run beats joining empty cells.
  const bigCommas = ",".repeat(nc);
  const runs = new Array(nc);
  for (let i = 0; i < nc; i++) runs[i] = bigCommas.slice(0, i);

  const fd = fs.openSync(outPath, "w");
  let parts = [header.join(","), "\n"];
  const scratch = new Array(nc);
  let start = 0;
  for (let r = 0; r < nRows; r++) {
    const end = rowEnds[r];
    const k = end - start;
    // Measured crossover: dense join wins once k^2 passes ~2*nc (the
    // sparse path pays an insertion sort, the dense path pays joining
    // nc mostly-empty slots).
    if (k * k > nc * 2) {
      // Dense row: place cells in a reused scratch row and join.
      for (let i = start; i < end; i++) scratch[pos[ids[i]]] = texts[i];
      parts.push(scratch.join(","), "\n");
      for (let i = start; i < end; i++) scratch[pos[ids[i]]] = undefined;
    } else {
      // Sparse row: convert ids to sorted positions, insertion-sort the
      // slice in place (k is small), then emit comma runs between cells.
      for (let i = start; i < end; i++) ids[i] = pos[ids[i]];
      for (let i = start + 1; i < end; i++) {
        const id = ids[i];
        const tx = texts[i];
        let j = i - 1;
        while (j >= start && ids[j] > id) {
          ids[j + 1] = ids[j];
          texts[j + 1] = texts[j];
          j--;
        }
        ids[j + 1] = id;
        texts[j + 1] = tx;
      }
      let cur = 0;
      for (let i = start; i < end; i++) {
        parts.push(runs[ids[i] - cur], texts[i]);
        cur = ids[i];
      }
      parts.push(runs[nc - 1 - cur], "\n");
    }
    start = end;
    if (parts.length > 8192) {
      fs.writeSync(fd, parts.join(""));
      parts = [];
    }
  }
  if (parts.length) fs.writeSync(fd, parts.join(""));
  fs.closeSync(fd);
}

main();
