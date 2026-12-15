# Fastest Nested JSON Flattener to Dotted CSV

[![make.fun](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/fiqirealme52-max/TrieGapDottedCsv/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/fiqirealme52-max/TrieGapDottedCsv/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

Reads the single `/input/<id>.in` file (a JSON array of objects), flattens
nested plain objects into dotted column names, and writes byte-exact CSV to
`/output/<id>.out`. Arrays stay as one compact-JSON cell, `null` and missing
fields are empty cells, columns are the union over all rows in default JS
sort order, and a field is quoted exactly when it contains a comma, a double
quote, LF, or CR.

## How it works

- `main.ts` is a one-line CommonJS trampoline into `main.cjs`, which avoids
  the ESM loader on the startup path.
- One `JSON.parse`, then a single flattening pass. Columns are interned
  through a path trie: each trie node caches its column id, so a repeated
  path costs one object lookup per segment and never rebuilds the dotted
  string. A dotted key (`"a.b"`) and a nested path (`a` → `b`) are different
  trie nodes that resolve to the same column through a full-name map,
  checked once per distinct path.
- Non-empty cells are stored as finished CSV text in two flat arrays
  (column id + text) with a row-end index; `null` and empty strings intern
  their column but store nothing.
- Emission is hybrid, chosen per row by measured crossover
  (`k*k > 2*nc` for `k` cells in `nc` columns): dense rows place cells in a
  reused scratch row and `join(",")`; sparse rows insertion-sort their cell
  slice by sorted column position and emit prebuilt comma runs between
  cells, so a 900-column row with 11 values never materializes 900 slots.
- Short arrays (≤ 12 elements) are serialized by a small custom writer that
  emits JSON with CSV-doubled quotes directly; longer arrays use
  `JSON.stringify` plus a quote-doubling pass. Output is written in chunks.

## Local benchmarks

Measured on the build machine (shared, slow CPU — absolute numbers are far
above a judge machine; the comparisons between variants are the signal).
In-process, parse excluded, median of repeated batches:

| input | shape | this build | dotted-string + Map | always dense |
|---|---|---|---|---|
| practice (812 KB, 1008 rows, 912 cols) | very sparse | 16.0 ms | 16.9 ms | 28.2 ms |
| dense log (1.36 MB, 5000 rows, ~18 cols) | dense | 11.8 ms | 15.6 ms | 12.0 ms |
| wide sparse (552 KB, 2000 rows, 300 cols) | sparse | 12.3 ms | 14.3 ms | 12.7 ms |
| arrays + hostile text (567 KB) | array-heavy | 9.8 ms | 10.3 ms | 9.8 ms |
| API users (1.1 MB, ~90 cols) | mid-density | 8.9 ms | 9.3 ms | 8.4 ms |
| deep nesting (865 KB, 32 levels) | deep | 6.2 ms | 31.7 ms | 6.2 ms |

Process-level (full Node startup + read + parse + write, median of 15):
practice 205 ms wall locally, of which ~130 ms is local Node startup;
the algorithm itself is parse-dominated on the practice input.

Correctness: byte-identical on all five public examples (two runs each),
and matched an independent naive oracle on hand-picked edge cases plus 300
seeded random fuzz inputs (dotted-key collisions, `__proto__`/`constructor`
keys, emoji vs U+E000 sort order, escapes, nested arrays, empty objects,
nulls, exponent numbers, comma/quote keys).
