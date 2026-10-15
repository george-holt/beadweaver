#!/usr/bin/env node
'use strict';
/**
 * Builds `plugin/` -- an extension-bundled Claude Code plugin loaded with `--plugin-dir`
 * (docs/design/clean-install.md "Plugin-dir delivery", bw-jhhv.1) -- from `kit/`: the manifest
 * (`.claude-plugin/plugin.json`), an empty hook registry (`hooks/hooks.json` -- bw-jhhv.2 adds the
 * merge gate next), the kit's commands and its policy doc, copied unmodified. `plugin/` is a build
 * artifact (gitignored, like `dist/`): every compile regenerates it from this checkout's own
 * `kit/`, never from a bead worktree's own copy, so a worktree's edit to `kit/` cannot change what
 * a dispatched session loads.
 *
 *   node scripts/kit/build-plugin.js [--kit <dir>] [--out <dir>]
 */
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_KIT = path.join(__dirname, '..', '..', 'kit');
const DEFAULT_OUT = path.join(__dirname, '..', '..', 'plugin');

const MANIFEST = {
  name: 'beadweaver-kit',
  description: "Beadweaver's bead-workflow kit (commands, policy), loaded by sessions Beadweaver dispatches.",
};

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function buildPlugin(kitDir, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  const commandsOut = path.join(outDir, 'commands');
  fs.mkdirSync(commandsOut, { recursive: true });
  for (const name of fs.readdirSync(path.join(kitDir, 'commands'))) {
    fs.copyFileSync(path.join(kitDir, 'commands', name), path.join(commandsOut, name));
  }
  fs.copyFileSync(path.join(kitDir, 'POLICY.md'), path.join(outDir, 'POLICY.md'));
  writeJson(path.join(outDir, '.claude-plugin', 'plugin.json'), MANIFEST);
  // No hook is registered yet: bw-jhhv.2 adds the merge gate here, running node "${CLAUDE_PLUGIN_ROOT}/...".
  writeJson(path.join(outDir, 'hooks', 'hooks.json'), { hooks: {} });
}

function main(argv) {
  const args = argv.slice();
  const opt = (name, def) => {
    const i = args.indexOf(name);
    if (i < 0) return def;
    return path.resolve(args.splice(i, 2)[1]);
  };
  const kitDir = opt('--kit', DEFAULT_KIT);
  const outDir = opt('--out', DEFAULT_OUT);
  buildPlugin(kitDir, outDir);
  console.log(`built ${outDir} from ${kitDir}`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { buildPlugin, MANIFEST };
