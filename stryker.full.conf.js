'use strict';
// Full mutation run (bw-jztx.4, lists derived at run time since bw-jztx.17): every src module with no top-level
// vscode require, against every unit test file that passes under plain mocha with the seal and process guard
// (scripts/mutation/mocha-setup.js). The lists come from .stryker-lists.json, written by
// scripts/mutation/derive-lists.js, which `npm run test:mutation:full` runs first. See docs/mutation-sample.md.
const { strykerConfig } = require('./scripts/mutation/derive-lists.js');

module.exports = strykerConfig(__dirname, {
  comment: 'Full mutation run: lists derived by scripts/mutation/derive-lists.js (bw-jztx.17).',
  mutateFilter: () => true,
  report: 'full',
});
