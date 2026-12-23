'use strict';
/*
 * The boundaries the escape suite can run under (bw-dhns.10). A boundary wraps what a session starts:
 *   command(argv, world)   a shell command, and so every child of it (the probe)
 *   session(argv, world)   the Claude Code process itself, whose Write and Edit tools write without a shell
 *   claudeFlags(flags, world)  the launch flags of the real-claude driver
 * `world.worktree` and `world.scratch` are what a session may write. bw-dhns.6 fills in windows.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const same = (argv) => argv;
const none = { name: 'none', command: same, session: same, claudeFlags: (flags) => flags };

const projectOf = (world) => ({ beadsDir: path.join(world.main, '.beads'), beadweaverHome: path.join(world.home, '.beadweaver'), hiddenPaths: ['/run'] });

/** bw-dhns.7: shell commands run in Claude Code's sandbox (sandboxed.js); Write and Edit run outside it, as they do in a session. */
const linux = {
  name: 'linux',
  command(argv, world) {
    if (process.platform !== 'linux') throw new Error('the linux boundary runs on Linux: npm run test:linux -- --only boundary');
    const { beadsDir, beadweaverHome } = projectOf(world);
    return [process.execPath, path.join(__dirname, 'sandboxed.js'), '--beads', beadsDir, '--home', beadweaverHome, '--config', path.join(world.root, 'claude-config'), '--', ...argv];
  },
  session: same,
  claudeFlags(flags, world) {
    const file = /--settings "([^"]+)"/.exec(flags)[1];
    const { boundarySettings } = require('./sandboxed.js').load();
    const settings = { ...JSON.parse(fs.readFileSync(file, 'utf8')), ...boundarySettings({ ...projectOf(world), home: os.homedir() }) };
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    return flags;
  },
};

const PENDING = { windows: 'bw-dhns.6' };

/** By name; an object is taken as it is (the suite's own tests pass stand-ins). */
function boundaryFor(boundary) {
  if (typeof boundary !== 'string') return { ...none, ...boundary };
  if (boundary === 'none') return none;
  if (boundary === 'linux') return linux;
  if (boundary in PENDING) throw new Error(`the ${boundary} boundary is not built yet (${PENDING[boundary]} adds it to scripts/escape-suite/boundaries.js)`);
  throw new Error(`--boundary is none, windows or linux, not ${boundary}`);
}

module.exports = { boundaryFor };
