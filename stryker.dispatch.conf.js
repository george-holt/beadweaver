'use strict';
// Mutation run over src/dispatch (bw-jztx.4, lists derived at run time since bw-jztx.17): the dispatcher core,
// sized to finish in about 2 hours on 4 workers. Same test set and exclusions as stryker.full.conf.js;
// ignoreStatic skips static mutants (module-level values, which no single test covers and so each rerun the
// whole suite). See docs/mutation-sample.md.
const { strykerConfig } = require('./scripts/mutation/derive-lists.js');

module.exports = strykerConfig(__dirname, {
  comment: 'Dispatch mutation run: src/dispatch only; lists derived by scripts/mutation/derive-lists.js (bw-jztx.17).',
  mutateFilter: (m) => m.startsWith('src/dispatch/'),
  report: 'dispatch',
  extra: { ignoreStatic: true },
});
