'use strict';
/**
 * Writing the gate-settings layers into a scratch home and workspace (bw-gvea). Shared by the Gates fixtures
 * (scripts/ui-review/fixtures/gates.js) and the bw-uvke.5 screenshot capture (scripts/demo/capture-bw-uvke-5.ts), so the
 * team layer is landed the one way: onto `refs/beadweaver/main` with git plumbing, never into the working tree.
 *
 *   writeJson(file, value)                      -> writes `value` as JSON (a string is written verbatim, for a broken file)
 *   landTeamSettings(workspace, settings, msg)  -> commits `.beadweaver/settings.json` onto refs/beadweaver/main
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}

/** Commits `.beadweaver/settings.json` onto `refs/beadweaver/main` without touching the working tree or HEAD. */
function landTeamSettings(workspace, settings, message = 'team gate settings') {
  const git = (args, input) => execFileSync('git', args, { cwd: workspace, input, encoding: 'utf8' }).trim();
  const text = typeof settings === 'string' ? settings : JSON.stringify(settings);
  const blob = git(['hash-object', '-w', '--stdin'], text);
  const sub = git(['mktree'], `100644 blob ${blob}\tsettings.json\n`);
  const tree = git(['mktree'], `040000 tree ${sub}\t.beadweaver\n`);
  const commit = git(['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', 'commit-tree', tree, '-m', message]);
  git(['update-ref', 'refs/beadweaver/main', commit]);
}

module.exports = { writeJson, landTeamSettings };
