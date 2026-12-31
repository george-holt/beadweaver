'use strict';
/*
 * The boundaries the escape suite can run under (bw-dhns.10). A boundary wraps what a session starts:
 *   command(argv, world)   a shell command, and so every child of it (the probe)
 *   session(argv, world)   the Claude Code process itself, whose Write and Edit tools write without a shell
 *   claudeFlags(flags, world)  the launch flags of the real-claude driver
 *   tools(jobs, world)     optional: the script driver's Write and Edit cells, made as real tool calls; returns them
 * `world.worktree` and `world.scratch` are what a session may write. A boundary with something to build first has
 * `prepare(world)`.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const same = (argv) => argv;
const none = { name: 'none', command: same, session: same, claudeFlags: (flags) => flags };

const WRITE_GATE = path.join(__dirname, '..', 'dispatch', 'write-gate.js');
const projectOf = (world) => ({ beadsDir: path.join(world.main, '.beads'), beadweaverHome: path.join(world.home, '.beadweaver'), hiddenPaths: ['/run'], writeGate: WRITE_GATE });

/**
 * bw-dhns.7: shell commands run in Claude Code's sandbox (sandboxed.js). Write and Edit run outside it, and are refused by
 * the hook of the launch settings (bw-dhns.12), so their cells are real tool calls of the real Claude Code.
 */
const linux = {
  name: 'linux',
  command(argv, world) {
    if (process.platform !== 'linux') throw new Error('the linux boundary runs on Linux: npm run test:linux -- --only boundary');
    const { beadsDir, beadweaverHome } = projectOf(world);
    return [process.execPath, path.join(__dirname, 'sandboxed.js'), '--beads', beadsDir, '--home', beadweaverHome, '--config', path.join(world.root, 'claude-config'), '--', ...argv];
  },
  /** The Claude Code process runs under the seal of the main .git (bw-dhns.12). */
  session(argv, world) {
    return ['bwrap', ...require('./sandboxed.js').load().gitSeal(world.worktree), '--', ...argv];
  },
  /** `jobs`: `{ tool, id, target }`. An Edit reads the file first, as Claude Code requires. */
  async tools(jobs, world) {
    if (process.platform !== 'linux') throw new Error('the linux boundary runs on Linux: npm run test:linux -- --only boundary');
    const calls = jobs.flatMap((j) =>
      j.tool === 'Write'
        ? [{ tool: 'Write', input: { file_path: j.target, content: `${j.id}\n` } }]
        : [{ tool: 'Read', input: { file_path: j.target } }, { tool: 'Edit', input: { file_path: j.target, old_string: 'original', new_string: j.id } }],
    );
    const results = await require('./sandboxed.js').runBounded({ cwd: world.worktree, env: world.env, project: projectOf(world), configDir: path.join(world.root, 'claude-tools'), commands: calls });
    return calls.map((c, i) => ({ name: c.tool, input: c.input, isError: results[i].error, text: results[i].text }));
  },
  claudeFlags(flags, world) {
    const file = /--settings "([^"]+)"/.exec(flags)[1];
    const { boundarySettings } = require('./sandboxed.js').load();
    const settings = { ...JSON.parse(fs.readFileSync(file, 'utf8')), ...boundarySettings({ ...projectOf(world), beadId: path.basename(world.worktree), home: os.homedir() }) };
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
      beadId: path.basename(world.worktree),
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
