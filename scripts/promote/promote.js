#!/usr/bin/env node
'use strict';

/*
 * npm run promote [<commit>]       install a VSIX built from <commit> (default: origin/main's tip)
 * npm run promote -- --rollback    reinstall the previously promoted commit
 *
 * Builds and packages the commit in a clean temporary checkout (never the working tree; no test
 * step -- the merge queue already verified the commit, bw-wxax),
 * installs it with `code --install-extension`, and records the commit -- and the one it replaces
 * -- in ~/.beadweaver/tool.json (or BEADWEAVER_HOME's). See scripts/promote/lib.js and
 * docs/decisions.md, "Tool and workpiece".
 *
 * It also installs the commit's kit/ into the current checkout (scripts/kit/install.js, bw-pqyd), so one
 * promote makes a guard or policy change take effect; a failed kit install exits non-zero.
 *
 * BEADWEAVER_CITY, when set, is a Gas City city directory (one with a city.toml): the same commit
 * also gets pinned there, as `imports.beadweaver`'s `version = "sha:<commit>"`, applied with
 * `gc import install` (bw-hs8.11) -- so one promote updates both backends. Unset, that step is
 * skipped; Lite-only installs have no city to pin.
 */

const { defaultHome, defaultCommit, promoteTo, rollback } = require('./lib');

function cityOptions() {
  const cityDir = process.env.BEADWEAVER_CITY;
  return cityDir ? { cityDir } : {};
}

function main() {
  const argv = process.argv.slice(2);
  const repoDir = process.cwd();
  const home = defaultHome();
  const options = cityOptions();
  const record = argv.includes('--rollback')
    ? rollback(repoDir, home, options)
    : promoteTo(repoDir, home, argv.find((a) => !a.startsWith('-')) ?? defaultCommit(repoDir), options);
  console.log(`tool install now at ${record.version} (${record.commit})${record.previousCommit ? `, previous: ${record.previousCommit}` : ''}`);
}

try {
  main();
} catch (err) {
  console.error(err.message || err);
  process.exitCode = 1;
}
