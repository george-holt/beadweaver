# Runner adapters

One file per session runner (bw-ucdc; `docs/design/clean-install.md` "Session runner comparison").
Each file exports:

```js
module.exports = {
  id: 'term',            // stable id used as the matrix row key and on the CLI (--runners term,bg-p,...)
  label: 'term (...)',    // the matrix's row label
  invocation: '...',      // optional: the command line / API call this runner makes, for the reader
  cells: {
    visibility: measured('...', ['evidence citation', ...]) | notMeasured('why not'),
    'launch-control': ...,
    permissions: ...,
    isolation: ...,
    'end-and-handoff': ...,
    lifecycle: ...,
    'take-over': ...,
    observability: ...,
    'cost-and-latency': ...,
  },
};
```

`measured`/`notMeasured` come from `../cell`; the dimension ids come from `../dimensions`.
`../matrix`'s `validateRunnerAdapter` checks every adapter has a cell for every dimension, that a
`measured` cell has a value and at least one evidence citation, and that a `not-measured` cell has
a reason — it is the interface contract, enforced, not just documented.

Adding a runner (e.g. bw-fmrd's `sdk` row): copy `sdk.js`'s shape, fill in real cells, add it to the
`RUNNERS` map in `../compare.js`. Nothing else changes.
