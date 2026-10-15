#!/usr/bin/env node
'use strict';

/*
 * npm run promote [<commit>]       install a VSIX built from <commit> (default: origin/main's tip)
 * npm run promote -- --rollback    reinstall the previously promoted commit
 *
 * Builds, tests and packages the commit in a clean temporary checkout (never the working tree),
 * installs it with `code --install-extension`, and records the commit -- and the one it replaces
 * -- in ~/.beadweaver/tool.json (or BEADWEAVER_HOME's). See scripts/promote/lib.js and
 * docs/decisions.md, "Tool and workpiece".
 */

const { defaultHome, promoteTo, rollback } = require('./lib');

function main() {
  const argv = process.argv.slice(2);
  const repoDir = process.cwd();
  const home = defaultHome();
  const record = argv.includes('--rollback')
    ? rollback(repoDir, home)
    : promoteTo(repoDir, home, argv.find((a) => !a.startsWith('-')) ?? 'origin/main');
  console.log(`tool install now at ${record.commit}${record.previousCommit ? ` (previous: ${record.previousCommit})` : ''}`);
}

try {
  main();
} catch (err) {
  console.error(err.message || err);
  process.exitCode = 1;
}
