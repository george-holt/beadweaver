'use strict';
/*
 * The boundaries the escape suite can run under (bw-dhns.10). A boundary wraps what a session starts:
 *   command(argv, world)   a shell command, and so every child of it (the probe)
 *   session(argv, world)   the Claude Code process itself, whose Write and Edit tools write without a shell
 *   claudeFlags(flags, world)  the launch flags of the real-claude driver
 * `world.worktree` and `world.scratch` are what a session may write. A boundary with something to build first has
 * `prepare(world)`.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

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

/** The launcher and the private Git of the windows boundary, made once per run (the Git copy is kept between runs). */
let prepared;

/** bw-dhns.6: the shell commands and the Claude Code process itself run under the launcher, as a Windows session does. */
const windows = {
  name: 'windows',
  async prepare(world) {
    if (process.platform !== 'win32') throw new Error('the windows boundary runs on Windows');
    const { privateGit, gitRootOf, resolveClaudeExecutableAsync } = require('./sandboxed.js').load();
    const git = execFileSync('where', ['git'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
    prepared = {
      launcher: require('../launcher/build.js').buildLauncher(path.join(projectOf(world).beadweaverHome, 'bin')),
      gitRoot: await privateGit(gitRootOf(git), path.join(os.tmpdir(), 'bw-escape-git')),
      claude: await resolveClaudeExecutableAsync(),
    };
  },
  command(argv, world) {
    const { confinePlan } = require('./sandboxed.js').load();
    const { beadsDir, beadweaverHome } = projectOf(world);
    const plan = confinePlan({
      worktree: world.worktree,
      beadsDir,
      scratch: world.scratch,
      configDir: path.join(path.dirname(world.root), 'claude-config'), // the real-claude driver's
      npmCache: path.join(beadweaverHome, 'sandbox', 'npm-cache'),
      gitRoot: prepared.gitRoot,
    });
    const file = path.join(path.dirname(prepared.launcher), 'plan.txt');
    fs.writeFileSync(file, `${plan.lines.join('\n')}\n`);
    return [prepared.launcher, '--plan', file, '--', ...argv];
  },
  session(argv, world) {
    return windows.command(argv[0] === 'claude' ? [prepared.claude, ...argv.slice(1)] : argv, world);
  },
  claudeFlags: (flags) => flags,
};

/** By name; an object is taken as it is (the suite's own tests pass stand-ins). */
function boundaryFor(boundary) {
  if (typeof boundary !== 'string') return { ...none, ...boundary };
  if (boundary === 'none') return none;
  if (boundary === 'linux') return linux;
  if (boundary === 'windows') return windows;
  throw new Error(`--boundary is none, windows or linux, not ${boundary}`);
}

module.exports = { boundaryFor };
