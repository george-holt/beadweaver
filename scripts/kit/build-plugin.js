#!/usr/bin/env node
'use strict';
/**
 * Builds `plugin/` -- an extension-bundled Claude Code plugin loaded with `--plugin-dir`
 * (docs/design/clean-install.md "Plugin-dir delivery", bw-jhhv.1) -- from `kit/`: the manifest
 * (`.claude-plugin/plugin.json`), the kit's commands and its policy doc, copied unmodified, and a
 * `hooks/hooks.json` registering the merge gate (`hooks/merge-gate.js`, with its `handoff.js`
 * dependency, copied unmodified from `scripts/dispatch/` -- bw-jhhv.2) and the always-on safety
 * guards (`GUARDS` below, bw-thax.4), each run through `hooks/guard.js`. `plugin/` is a build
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
const { spawnSync } = require('node:child_process');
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

/*
 * bw-thax.4 (epic bw-njnn): the always-on safety guards, shipped next to the merge gate so a repo with nothing of
 * Beadweaver's installed is still guarded. Each is kit/hooks/<name>.js, copied unmodified with everything it requires
 * (requireClosure), and registered through the guard runner (scripts/kit/plugin-guard.js, shipped as hooks/guard.js),
 * which stands down where the repo's own kit already runs that guard. Matchers and timeouts are
 * kit/settings.fragment.json's (src/test/suite/dispatch/pluginGuards.test.ts holds the matchers equal).
 *
 * There is no switch here, and none may be added: a safety guard has no off switch that a session or a file in the
 * repo can reach (the decision on bw-njnn). The rules a user may change are settings (epic bw-xwhc), never this list.
 */
const GUARDS = [
  { name: 'bd-claim-guard', matcher: 'Bash|PowerShell|Monitor|Edit|Write|MultiEdit|NotebookEdit', timeout: 10 },
  { name: 'bd-store-guard', matcher: 'Bash|PowerShell|Edit|Write', timeout: 10 },
  { name: 'process-kill-guard', matcher: 'Bash|PowerShell', timeout: 10 },
  { name: 'gate-approval-guard', matcher: 'Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit', timeout: 10 },
  { name: 'forbidden-actions-guard', matcher: 'Bash|PowerShell', timeout: 15 },
];
const GUARD_RUNNER = path.join(__dirname, 'plugin-guard.js');
// Files build-plugin.js puts in hooks/ itself; a kit file of the same name must never replace one.
const RESERVED = new Set(['merge-gate.js', 'handoff.js', 'guard.js', 'hooks.json']);

/** hooks.json's content: the merge gate, then one group per guard in `names` (GUARDS order). */
function hooksFor(names) {
  const guards = GUARDS.filter((g) => names.includes(g.name)).map((g) => ({
    matcher: g.matcher,
    hooks: [{ type: 'command', command: `node "\${CLAUDE_PLUGIN_ROOT}/hooks/guard.js" ${g.name}`, timeout: g.timeout }],
  }));
  return { hooks: { PreToolUse: [...HOOKS.hooks.PreToolUse, ...guards] } };
}

/**
 * `entry` and every file it requires by a relative path, transitively, as absolute paths. Throws on a require that
 * does not resolve or that leaves `root`: the copy would then fail at the first tool call of an installed extension.
 */
function requireClosure(entry, root) {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!file.endsWith('.js')) return;
    const source = fs.readFileSync(file, 'utf8');
    for (const m of source.matchAll(/require\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g)) {
      const base = path.resolve(path.dirname(file), m[2]);
      const found = [base, `${base}.js`, `${base}.json`, path.join(base, 'index.js')].find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
      if (!found) throw new Error(`build-plugin: ${file} requires ${m[2]}, which does not exist`);
      if (path.relative(root, found).startsWith('..')) throw new Error(`build-plugin: ${file} requires ${m[2]}, outside ${root}`);
      walk(found);
    }
  };
  walk(entry);
  return [...seen];
}

/** The kit source's commit, for the `kit:<sha>` tag in every guard message (kit/hooks/lib/rule-id.js reads <plugin>/VERSION), or null. */
function kitCommit(kitDir) {
  try {
    const r = spawnSync('git', ['-C', kitDir, 'rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8', windowsHide: true });
    return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
  } catch {
    return null;
  }
}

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

  // bw-thax.4: the safety guards the kit holds, each with its require closure, at the same relative path under hooks/.
  const kitHooks = path.join(kitDir, 'hooks');
  const shipped = GUARDS.filter((g) => fs.existsSync(path.join(kitHooks, `${g.name}.js`))).map((g) => g.name);
  for (const name of shipped) {
    for (const file of requireClosure(path.join(kitHooks, `${name}.js`), kitHooks)) {
      const rel = path.relative(kitHooks, file);
      if (RESERVED.has(rel)) throw new Error(`build-plugin: kit/hooks/${rel} would replace the plugin's own hooks/${rel}`);
      fs.mkdirSync(path.dirname(path.join(hooksOut, rel)), { recursive: true });
      fs.copyFileSync(file, path.join(hooksOut, rel));
    }
  }
  if (shipped.length > 0) {
    fs.copyFileSync(GUARD_RUNNER, path.join(hooksOut, 'guard.js'));
    const commit = kitCommit(kitDir);
    if (commit) fs.writeFileSync(path.join(outDir, 'VERSION'), `${commit}\n`);
  }
  writeJson(path.join(hooksOut, 'hooks.json'), hooksFor(shipped));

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
  return { guards: shipped };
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
  const { guards } = buildPlugin(kitDir, outDir, dispatchDir);
  // The build that ships must hold every safety guard: a missing one is a customer repo left unguarded, so it fails
  // the compile instead of passing quietly (buildPlugin itself ships what a kit holds, for fixture kits in tests).
  const missing = GUARDS.map((g) => g.name).filter((name) => !guards.includes(name));
  if (missing.length > 0) {
    console.error(`build-plugin: ${kitDir} has no ${missing.map((m) => `hooks/${m}.js`).join(', ')}; the plugin would ship without ${missing.length === 1 ? 'that safety guard' : 'those safety guards'}`);
    return 1;
  }
  console.log(`built ${outDir} from ${kitDir} and ${dispatchDir}`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { buildPlugin, hooksFor, requireClosure, MANIFEST, HOOKS, GUARDS, DEFAULT_KIT, DEFAULT_OUT, DEFAULT_DISPATCH };
