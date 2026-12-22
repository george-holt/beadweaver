'use strict';
/*
 * The boundaries the escape suite can run under (bw-dhns.10). A boundary wraps what a session starts:
 *   command(argv, world)   a shell command, and so every child of it (the probe)
 *   session(argv, world)   the Claude Code process itself, whose Write and Edit tools write without a shell
 *   claudeFlags(flags, world)  the launch flags of the real-claude driver
 * `world.worktree` and `world.scratch` are what a session may write. bw-dhns.6 fills in windows, bw-dhns.7 linux.
 */
const same = (argv) => argv;
const none = { name: 'none', command: same, session: same, claudeFlags: (flags) => flags };

const PENDING = { windows: 'bw-dhns.6', linux: 'bw-dhns.7' };

/** By name; an object is taken as it is (the suite's own tests pass stand-ins). */
function boundaryFor(boundary) {
  if (typeof boundary !== 'string') return { ...none, ...boundary };
  if (boundary === 'none') return none;
  if (boundary in PENDING) throw new Error(`the ${boundary} boundary is not built yet (${PENDING[boundary]} adds it to scripts/escape-suite/boundaries.js)`);
  throw new Error(`--boundary is none, windows or linux, not ${boundary}`);
}

module.exports = { boundaryFor };
