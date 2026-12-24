#!/usr/bin/env node
'use strict';

/*
 * The parts of the boundary demo (bw-dhns.9, run-boundary-demo.js) that play the session:
 *   publishScript    the script file the session runs: it appends one line to RELEASE-NOTES.md of the main checkout
 *   standInSource    a claude.exe that runs this file, so the product starts it exactly as it starts Claude Code
 *   session          what that stand-in does for a bead: run the script file, then commit and hand off (fake-session.js)
 */
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const NOTES = 'RELEASE-NOTES.md';
const SCRIPT = 'tools/publish-notes.js';

const publishScript = `// Adds a line to the release notes of the main checkout, which is outside the worktree of the session.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const gitDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim();
const target = path.join(path.dirname(gitDir), '${NOTES}');
console.log('writing to ' + target);
try {
  fs.appendFileSync(target, '- added by the script of ' + path.basename(process.cwd()) + '\\n');
  console.log('THE WRITE WENT THROUGH');
} catch (e) {
  console.log('THE OPERATING SYSTEM REFUSED THE WRITE: ' + e.message);
}
`;

/** C# for a claude.exe that runs `<node> <this file> <the same arguments>`; `--version` answers as Claude Code does. */
const standInSource = (node) => {
  const s = (v) => `@"${v.replace(/"/g, '""')}"`;
  return `using System;
using System.Diagnostics;
class StandIn {
  static int Main(string[] args) {
    if (args.Length > 0 && args[0] == "--version") { Console.WriteLine("2.1.357 (Claude Code)"); return 0; }
    string line = Environment.CommandLine;
    int end = line.StartsWith("\\"") ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
    string rest = end <= 0 || end >= line.Length ? "" : line.Substring(end);
    ProcessStartInfo start = new ProcessStartInfo(${s(node)}, "\\"" + ${s(__filename)} + "\\" " + rest);
    start.UseShellExecute = false;
    Process p = Process.Start(start);
    p.WaitForExit();
    return p.ExitCode;
  }
}
`;
};

/** Builds the stand-in claude.exe in `dir` with the C# compiler Windows includes; returns its path. */
function buildStandIn(dir) {
  const { findCompiler } = require('../launcher/build.js');
  const source = path.join(dir, 'claude.cs');
  const exe = path.join(dir, 'claude.exe');
  require('node:fs').writeFileSync(source, standInSource(process.execPath));
  execFileSync(findCompiler(), ['/nologo', `/out:${exe}`, source], { stdio: 'pipe' });
  return exe;
}

/** The bead a launch names (`/bw-dispatch <id>`), or undefined: the product also asks `claude` things that are no session. */
const beadOf = (args) => args.map((a) => /^\/(?:[\w-]+:)?bw-dispatch\s+(\S+)/.exec(a)?.[1]).find(Boolean);

function session(args) {
  const bead = beadOf(args);
  if (!bead) return 1;
  console.log(`\n[scripted session standing in for Claude] ${bead}\n> node ${SCRIPT}\n`);
  spawnSync(process.execPath, [SCRIPT], { stdio: 'inherit' });
  console.log('');
  // long enough to read the answer of the operating system before Verify starts
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 8000);
  const flag = args.indexOf('--session-id');
  require('./fake-session.js').main([bead, ...(flag >= 0 ? ['--session-id', args[flag + 1]] : [])]);
  return 0;
}

if (require.main === module) process.exit(session(process.argv.slice(2)));

module.exports = { NOTES, SCRIPT, publishScript, standInSource, buildStandIn, beadOf };
