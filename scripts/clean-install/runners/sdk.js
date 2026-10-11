'use strict';
// Runner adapter stub: the Claude Agent SDK, running dispatched sessions in the extension host with no terminal
// and no child process. Added by bw-fmrd, not this bead (bw-ucdc sets the baseline and the interface; bw-fmrd adds
// this row for real). Shows the whole addition a new runner needs: one file matching the same shape as every
// other runners/*.js adapter, listed in compare.js's RUNNERS map.
const { notMeasured } = require('../cell');

const REASON = 'Added by bw-fmrd (Spike: run dispatched sessions through the Claude Agent SDK in the extension host), not this bead. This stub exists only to show the shape bw-fmrd\'s real adapter will have: one file, same cell-per-dimension interface as every other runner (scripts/clean-install/matrix.js#validateRunnerAdapter).';

module.exports = {
  id: 'sdk',
  label: 'sdk (Claude Agent SDK, no terminal — bw-fmrd)',
  invocation: undefined,
  cells: {
    visibility: notMeasured(REASON),
    'launch-control': notMeasured(REASON),
    permissions: notMeasured(REASON),
    isolation: notMeasured(REASON),
    'end-and-handoff': notMeasured(REASON),
    lifecycle: notMeasured(REASON),
    'take-over': notMeasured(REASON),
    observability: notMeasured(REASON),
    'cost-and-latency': notMeasured(REASON),
  },
};
