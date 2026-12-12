'use strict';
// Reset the bw-demo test workspace to its documented seed (docs/testing.md, bw-fqzx).
//   node scripts/seed-bw-demo.js [--scenario basic|complex] [path-to-bw-demo]   (default: basic, ~/source/bw-demo)
// DESTROYS everything in the target: all beads are deleted, bead/* branches and worktrees are
// removed, and main is hard-reset to the `seed-baseline` tag (created at HEAD on the first run).
// Safe by construction only because the target is a disposable workspace, so it refuses anything
// that is not a beads workspace with prefix `demo`. Local only — it never touches a remote.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { complexScenario } = require('./seed-bw-demo-complex.js');
const { acquire } = require('./demo-lock.js');
const { installKit } = require('./kit/install.js');
const { tempWorkspace, removeTempWorkspace } = require('./temp-workspace.js');

const BASELINE_TAG = 'seed-baseline';
const KIT_DIR = path.join(__dirname, '..', 'kit');
// installKit only seeds `decisions`/`components` in config.json; this key is this workspace's own
// choice (bw-rcxh.5), so a reinstall has to set it again itself. No `idFormat`: bw-demo's beads use
// the demo- prefix, not bw- ids, so bd-create-guard must not demand one there (bw-mrmg).
const KIT_CONFIG_EXTRA = { dispatchHumanLabel: true };
const KIT_GIT_ID = ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost'];

// Fixed ids so docs/testing.md can name them. Each key is what the bead demonstrates.
const SEEDS = [
  {
    key: 'quick-a',
    id: 'demo-shout',
    title: 'Add a --shout flag to greet',
    description:
      'greet.py prints "Hello, <name>!". Add a --shout flag that upper-cases the whole greeting. ' +
      'Touches greet.py and test_greet.py only.',
    acceptance:
      '1. `python greet.py --shout Ada` prints `HELLO, ADA!`\n' +
      '2. `python greet.py Ada` still prints `Hello, Ada!`\n' +
      '3. test_greet.py covers both and passes',
    priority: '1',
  },
  {
    key: 'quick-b',
    id: 'demo-bye',
    title: 'Add a farewell function',
    description:
      'Add farewell.py with farewell(name) returning "Goodbye, <name>!", plus its own test file. ' +
      'Touches new files only, so it cannot conflict with demo-shout.',
    acceptance:
      '1. farewell("Ada") returns "Goodbye, Ada!"\n' +
      '2. test_farewell.py covers it and passes',
    priority: '1',
  },
  {
    key: 'needs-input',
    id: 'demo-lang',
    title: 'Greet in the visitor\'s language',
    description:
      'greet.py is English only. Add multi-language greetings. Which languages, and whether the ' +
      'choice is a flag or an environment variable, is the owner\'s call and is NOT specified here — ' +
      'a session should ask rather than guess.',
    acceptance:
      '1. The languages to support are confirmed by the owner\n' +
      '2. greet.py greets in each confirmed language, with a test per language',
    priority: '2',
  },
  {
    key: 'no-ac',
    id: 'demo-readme',
    title: 'Tidy the README',
    description: 'README.md is thin. Make it nicer. (Deliberately has no acceptance criteria.)',
    priority: '3',
  },
];

function run(cwd, cmd, args, opts = {}) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}
const git = (cwd, ...args) => run(cwd, 'git', args);
// On Windows bd is an npm .cmd shim, which cannot be spawned without a shell, and a shell mangles
// the quotes in titles and acceptance text. So find the real bd.exe the shim wraps and call it directly.
function bdBinary() {
  if (process.platform !== 'win32') return 'bd';
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const exe = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.exe');
    if (fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(exe)) return exe;
  }
  return 'bd';
}
const BD = bdBinary();
const bd = (cwd, ...args) => run(cwd, BD, args);

function assertDemoWorkspace(target) {
  let ok = false;
  try {
    // `bd where` names the prefix only for an embedded store; a server-mode one (bw-tvbc) prints just the paths.
    ok = fs.existsSync(path.join(target, '.beads')) && (/prefix:\s*demo\b/.test(bd(target, 'where')) || bd(target, 'config', 'get', 'issue_prefix').trim() === 'demo');
  } catch { /* falls through to the refusal */ }
  if (!ok) throw new Error(`${target} is not a bw-demo beads workspace (bd prefix \`demo\`); refusing to reset it`);
}

function hasKit(target) {
  return fs.existsSync(path.join(target, '.claude', 'kit', 'VERSION'));
}

// A reseed's `git reset --hard` to seed-baseline removes any kit commit layered on top of it (the
// tag predates the kit install, bw-jygb). If the kit was there before the reset, put it back and
// commit it as its own fixed commit rather than baking it into seed-baseline itself or leaving it
// uncommitted: the tag keeps meaning "just the demo app" for the automated runs that build fresh
// from scripts/demo/fixture/ and install the kit into it themselves, unaffected either way
// (docs/testing.md, "bw-demo carries the kit").
function reinstallKit(target) {
  const drift = installKit(KIT_DIR, target);
  const configFile = path.join(target, '.claude', 'kit', 'config.json');
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  let configChanged = false;
  for (const [k, v] of Object.entries(KIT_CONFIG_EXTRA)) {
    if (config[k] !== v) { config[k] = v; configChanged = true; }
  }
  if (configChanged) {
    fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
    if (!drift.includes('.claude/kit/config.json')) drift.push('.claude/kit/config.json');
  }
  if (!drift.length) return;
  git(target, 'add', ...drift);
  git(target, ...KIT_GIT_ID, 'commit', '-q', '-m', 'Reinstall the kit after reseed');
}

function resetCode(target) {
  const hadKit = hasKit(target);
  const tags = git(target, 'tag', '--list', BASELINE_TAG).trim();
  if (!tags) git(target, 'tag', BASELINE_TAG);
  // Remove bead worktrees first, or their branches cannot be deleted.
  // The main worktree is told apart by its real path (bw-fuyk): git prints C:/Users/runneradmin/..., while a temp directory
  // can arrive as C:\Users\RUNNER~1\... on Windows, so comparing the plain strings took the main checkout for a bead's.
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  for (const line of git(target, 'worktree', 'list', '--porcelain').split('\n')) {
    const m = /^worktree (.+)$/.exec(line);
    if (m && real(m[1]) !== real(target)) git(target, 'worktree', 'remove', '--force', m[1]);
  }
  git(target, 'worktree', 'prune');
  git(target, 'checkout', '-q', 'main');
  for (const b of git(target, 'branch', '--list', 'bead/*', '--format=%(refname:short)').split('\n').filter(Boolean)) {
    git(target, 'branch', '-D', b);
  }
  git(target, 'reset', '--hard', '-q', BASELINE_TAG);
  if (hadKit) reinstallKit(target);
}

// git reset --hard leaves untracked files alone, so a workspace settings file from another test (the survival
// one sets sessionCommand to a sleeper) would outlive every reseed and beat the runners' profile settings (bw-phxb.10).
function removeUntrackedSettings(target) {
  const file = path.join(target, '.vscode', 'settings.json');
  if (!fs.existsSync(file)) return [];
  fs.rmSync(file);
  return [file];
}

function seedBasic(target) {
  for (const s of SEEDS) {
    const args = ['cre' + 'ate', '--id', s.id, '--title', s.title, '--description', s.description, '-t', 'task', '-p', s.priority, '--silent'];
    if (s.acceptance) args.push('--acceptance', s.acceptance);
    bd(target, ...args);
  }
}

// The complex scenario goes in through one `bd import` of JSONL (statuses, labels and
// dependencies included): ~70 beads and ~100 edges one call at a time took minutes.
function seedComplex(target) {
  const { beads, deps } = complexScenario();
  const rows = beads.map((b) => ({
    id: b.id,
    title: b.title,
    description: b.description || `${b.title}. Fixture bead from the bw-demo "complex" seed (docs/testing.md); there is nothing to implement.`,
    issue_type: b.type,
    priority: Number(b.priority),
    status: b.status || 'open',
    ...(b.status === 'closed' ? { close_reason: 'Seeded as already done' } : {}),
    ...(b.acceptance ? { acceptance_criteria: b.acceptance } : {}),
    ...(b.labels ? { labels: b.labels } : {}),
    ...(b.metadata ? { metadata: b.metadata } : {}),
    dependencies: [
      ...(b.epic ? [{ issue_id: b.id, depends_on_id: b.epic, type: 'parent-child' }] : []),
      ...deps.filter((d) => d.id === b.id).map((d) => ({ issue_id: d.id, depends_on_id: d.on, type: d.type })),
    ],
  }));
  const file = path.join(tempWorkspace('bw-demo-seed-'), 'complex.jsonl');
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  try {
    bd(target, 'import', file);
  } finally {
    removeTempWorkspace(path.dirname(file));
  }
}

const SCENARIOS = { basic: seedBasic, complex: seedComplex };

// Waits for, or refuses, a workspace another process holds the bw-demo lock on (bw-vhyy); a runner that already
// holds it (and so exported BW_DEMO_LOCK) passes straight through.
async function seed(target, scenario = 'basic') {
  checkSeedTarget(target, scenario);
  const release = await acquire(target, `seed-bw-demo --scenario ${scenario}`);
  try {
    return seedUnlocked(target, scenario);
  } finally {
    await release();
  }
}

function checkSeedTarget(target, scenario) {
  if (!SCENARIOS[scenario]) throw new Error(`unknown scenario ${scenario}; expected one of ${Object.keys(SCENARIOS).join(', ')}`);
  assertDemoWorkspace(target);
}

/** The reset itself, without the lock: for a workspace the caller has just built in its own temp directory. */
function seedUnlocked(target, scenario = 'basic') {
  checkSeedTarget(target, scenario);
  const existing = JSON.parse(bd(target, 'list', '--all', '--json', '--limit', '0')).map((b) => b.id);
  if (existing.length) bd(target, 'delete', ...existing, '--cascade', '--force');
  resetCode(target);
  const removed = removeUntrackedSettings(target);
  SCENARIOS[scenario](target);
  return { removed };
}

module.exports = { seed, seedUnlocked, SEEDS, BD };

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--scenario');
  const scenario = i >= 0 ? args.splice(i, 2)[1] : 'basic';
  const target = path.resolve(args[0] || path.join(os.homedir(), 'source', 'bw-demo'));
  seed(target, scenario).then(
    ({ removed }) => {
      console.log(`Reset ${target} to the "${scenario}" seed`);
      for (const f of removed) console.log(`  removed untracked ${f}`);
      if (scenario === 'basic') for (const s of SEEDS) console.log(`  ${s.id}  ${s.title}`);
    },
    (e) => {
      console.error(e.message);
      process.exit(1);
    },
  );
}
