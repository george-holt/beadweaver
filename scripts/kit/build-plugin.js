#!/usr/bin/env node
'use strict';
/**
 * Builds `plugin/` -- an extension-bundled Claude Code plugin loaded with `--plugin-dir`
 * (docs/design/clean-install.md "Plugin-dir delivery", bw-jhhv.1) -- from `kit/`: the manifest
 * (`.claude-plugin/plugin.json`), the kit's commands and its policy doc, copied unmodified, and a
 * `hooks/hooks.json` registering the merge gate (`hooks/merge-gate.js`, with its `handoff.js`
 * dependency, copied unmodified from `scripts/dispatch/` -- bw-jhhv.2). `plugin/` is a build
 * artifact (gitignored, like `dist/`): every compile regenerates it from this checkout's own
 * `kit/` and `scripts/dispatch/`, never from a bead worktree's own copy, so a worktree's edit to
 * either cannot change what a dispatched session loads.
 *
 * The copied `merge-gate.js`'s `require('./handoff.js')` and the copied `handoff.js`'s
 * `require('../../kit/hooks/lib/handoff.js')` both resolve correctly after the copy only because
 * `plugin/hooks/` sits at the same depth under the extension root as `scripts/dispatch/` does --
 * two levels down, with `kit/` a sibling at the root. Both the dev checkout and the packaged VSIX
 * keep that layout (`kit/hooks/lib/handoff.js` and `scripts/dispatch/handoff.js` are carved into
 * the VSIX by `.vscodeignore`).
 *
 *   node scripts/kit/build-plugin.js [--kit <dir>] [--out <dir>] [--dispatch <dir>]
 */
const fs = require('node:fs');
const path = require('node:path');
const { stealthDispatchContract } = require('./stealth-contract.js');

const DEFAULT_KIT = path.join(__dirname, '..', '..', 'kit');
const DEFAULT_OUT = path.join(__dirname, '..', '..', 'plugin');
const DEFAULT_DISPATCH = path.join(__dirname, '..', 'dispatch');
// The dispatch command is not a kit command (it is Beadweaver's, not the kit's); Stealth launches it from the plugin (bw-dfsv.3).
const DEFAULT_DISPATCH_COMMAND = path.join(__dirname, '..', '..', '.claude', 'commands', 'bw-dispatch.md');

const MANIFEST = {
  name: 'beadweaver-kit',
  description: "Beadweaver's bead-workflow kit (commands, policy, merge gate), loaded by sessions Beadweaver dispatches.",
};

// docs/design/clean-install.md "Plugin-dir delivery: the five untested items" confirmed this exact shape
// (`${CLAUDE_PLUGIN_ROOT}/hooks/<script>.js`) fires and denies under full isolation (bw-ymxw).
const HOOKS = {
  hooks: {
    PreToolUse: [
      {
        matcher: 'Bash|PowerShell',
        hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/merge-gate.js"' }],
      },
    ],
  },
};

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function buildPlugin(kitDir = DEFAULT_KIT, outDir = DEFAULT_OUT, dispatchDir = DEFAULT_DISPATCH, dispatchCommand = DEFAULT_DISPATCH_COMMAND) {
  fs.rmSync(outDir, { recursive: true, force: true });
  const commandsOut = path.join(outDir, 'commands');
  fs.mkdirSync(commandsOut, { recursive: true });
  for (const name of fs.readdirSync(path.join(kitDir, 'commands'))) {
    fs.copyFileSync(path.join(kitDir, 'commands', name), path.join(commandsOut, name));
  }
  if (fs.existsSync(dispatchCommand)) {
    fs.copyFileSync(dispatchCommand, path.join(commandsOut, 'bw-dispatch.md'));
    // bw-dfsv.4: the Stealth session's contract, derived from the same file.
    fs.writeFileSync(path.join(commandsOut, 'bw-dispatch-stealth.md'), stealthDispatchContract(fs.readFileSync(dispatchCommand, 'utf8')));
  }
  fs.copyFileSync(path.join(kitDir, 'POLICY.md'), path.join(outDir, 'POLICY.md'));
  writeJson(path.join(outDir, '.claude-plugin', 'plugin.json'), MANIFEST);

  const hooksOut = path.join(outDir, 'hooks');
  fs.mkdirSync(hooksOut, { recursive: true });
  fs.copyFileSync(path.join(dispatchDir, 'merge-gate.js'), path.join(hooksOut, 'merge-gate.js'));
  fs.copyFileSync(path.join(dispatchDir, 'handoff.js'), path.join(hooksOut, 'handoff.js'));
  writeJson(path.join(hooksOut, 'hooks.json'), HOOKS);

  // bw-nxjr: the phase reporter the Stealth contract calls (a Stealth repo has no .claude/kit). It requires
  // ../hooks/lib/bd-common relative to itself, so plugin/scripts/ + plugin/hooks/lib/ mirror the kit layout.
  const phaseSrc = path.join(kitDir, 'scripts', 'bw-phase.js');
  if (fs.existsSync(phaseSrc)) {
    fs.mkdirSync(path.join(outDir, 'scripts'), { recursive: true });
    fs.copyFileSync(phaseSrc, path.join(outDir, 'scripts', 'bw-phase.js'));
    fs.mkdirSync(path.join(hooksOut, 'lib'), { recursive: true });
    fs.copyFileSync(path.join(kitDir, 'hooks', 'lib', 'bd-common.js'), path.join(hooksOut, 'lib', 'bd-common.js'));
    // bw-kszn: bw-phase.js appends to the bead's local event log through this module.
    fs.copyFileSync(path.join(kitDir, 'hooks', 'lib', 'local-events.js'), path.join(hooksOut, 'lib', 'local-events.js'));
  }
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
  const dispatchDir = opt('--dispatch', DEFAULT_DISPATCH);
  buildPlugin(kitDir, outDir, dispatchDir);
  console.log(`built ${outDir} from ${kitDir} and ${dispatchDir}`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { buildPlugin, MANIFEST, HOOKS, DEFAULT_KIT, DEFAULT_OUT, DEFAULT_DISPATCH };
