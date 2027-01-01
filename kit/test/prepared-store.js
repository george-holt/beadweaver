'use strict';

/*
 * Prepared bead stores for tests (bw-jnuc).
 *
 * A test that needs a fresh bead store used to run `bd init` in its sandbox: about 6-12 s a call, and
 * the three test tiers that use real bd (kit, integration, scripts) run it hundreds of times. Here
 * `initStore(args, { cwd })` takes the same arguments `bd init` would, runs the real `bd init` once
 * per (bd binary, arguments, git setup) in a template directory under the OS temp, and gives every
 * later caller a copy of what init wrote (the .beads directory, about 10 ms). Each caller gets its
 * own copy, so no two tests share a store; the template is only ever read.
 *
 * What is NOT copied, and falls back to the real `bd init`: server, external and stealth stores
 * (they keep state outside the directory), a target that already has a .beads directory, and an init
 * that changed a file the sandbox already had (it would not be a plain copy). A test that is about
 * store setup itself calls `realInit()` (or runs `bd init` itself), never `initStore`.
 *
 * Lives in kit/ and requires nothing outside kit/, because the kit is installed standalone into other
 * repos; the root repo's src/ and scripts/ tests require it from here.
 */

const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { runBd } = require(path.join(__dirname, '..', 'hooks', 'lib', 'bd-common'));

// bw-esdf: a test run on its own (not through run-all.js) that makes its bd store here also has bd's usage metrics off.
// Otherwise bd's detached `bd send-metrics` keeps the sandbox as its cwd and the test cannot remove it at the end (EBUSY
// on Windows). bd reads an empty DO_NOT_TRACK as ON, so the value is always set to '1'.
process.env.DO_NOT_TRACK = '1';

/* Flags whose store is not a self-contained directory under cwd: always the real init. */
const NOT_COPYABLE_FLAGS = ['--server', '--external', '--stealth', '--contributor', '--team', '--shared-server'];

function tempRoot() {
  return path.join(fs.realpathSync(os.tmpdir()), 'beadweaver-prepared-stores');
}

function stat(p) {
  try {
    const s = fs.statSync(p);
    return `${p}:${s.size}:${Math.floor(s.mtimeMs)}`;
  } catch {
    return null;
  }
}

/* Identity of the bd that will run: its executable, and the npm package behind a shim. No process spawned. */
let cachedBinaryId;
function bdBinaryId() {
  if (cachedBinaryId !== undefined) return cachedBinaryId;
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD').split(';') : [''];
  const parts = [];
  for (const dir of (process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const exe = path.join(dir, `bd${ext}`);
      if (!fs.existsSync(exe)) continue;
      parts.push(stat(exe));
      parts.push(stat(path.join(dir, 'node_modules', '@beads', 'bd', 'package.json')));
      parts.push(stat(path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.exe')));
      cachedBinaryId = parts.filter(Boolean).join('|');
      return cachedBinaryId;
    }
  }
  cachedBinaryId = '';
  return cachedBinaryId;
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}

function gitFacts(dir) {
  if (!fs.existsSync(path.join(dir, '.git'))) return { isRepo: false, hasCommits: false, role: '' };
  let role = '';
  let hasCommits = true;
  try {
    git(['rev-parse', '--verify', '-q', 'HEAD'], dir);
  } catch {
    hasCommits = false;
  }
  try {
    role = git(['config', '--get', 'beads.role'], dir).trim();
  } catch {
    /* unset */
  }
  return { isRepo: true, hasCommits, role };
}

function topLevel(dir) {
  const out = {};
  for (const name of fs.readdirSync(dir)) {
    if (name === '.git') continue;
    const p = path.join(dir, name);
    out[name] = fs.statSync(p).isFile() ? fs.readFileSync(p, 'utf8') : null;
  }
  return out;
}

/* Bump when prepareTemplate builds a template differently, so templates an older recipe left are not reused. */
const TEMPLATE_RECIPE = 3;

function templateKey(initArgs, facts, env) {
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify([TEMPLATE_RECIPE, bdBinaryId(), initArgs, facts, env && env.BEADS_DIR ? 1 : 0]));
  return h.digest('hex').slice(0, 20);
}

/* The real thing: `bd init <initArgs>` in `cwd`. */
function realInit(initArgs, opts) {
  return runBd(['init', ...initArgs], opts);
}

/*
 * Build (or find) the template for this key. Returns its directory, or null when init changed
 * something that is not a plain top-level copy. Concurrent builders (kit tests run as parallel
 * processes) each build privately and rename into place; the loser discards its own.
 */
function prepareTemplate(initArgs, facts, opts, built = { value: false }) {
  const root = tempRoot();
  const key = templateKey(initArgs, facts, opts.env);
  const finalDir = path.join(root, key);
  if (fs.existsSync(path.join(finalDir, 'ready'))) return finalDir;
  if (fs.existsSync(path.join(finalDir, 'not-copyable'))) return null;

  fs.mkdirSync(root, { recursive: true });
  built.value = true;
  const building = fs.mkdtempSync(path.join(root, `build-${key}-`));
  const work = path.join(building, 'work');
  fs.mkdirSync(work);
  try {
    if (facts.isRepo) {
      git(['init', '-q', '-b', 'master', work]);
      git(['-C', work, 'config', 'user.email', 'test@example.com']);
      git(['-C', work, 'config', 'user.name', 'Test']);
      if (facts.role) git(['-C', work, 'config', 'beads.role', facts.role]);
    }
    fs.writeFileSync(path.join(work, 'README.md'), 'sandbox\n');
    // A repo with a commit when the target has one: bd init also commits what it wrote, only then.
    if (facts.hasCommits) {
      git(['-C', work, 'add', '.']);
      git(['-C', work, 'commit', '-q', '-m', 'init']);
    }
    const headBefore = facts.hasCommits ? git(['-C', work, 'rev-parse', 'HEAD']).trim() : '';
    const before = topLevel(work);
    realInit(initArgs, { ...opts, cwd: work });
    const after = topLevel(work);
    const created = [];
    let plain = true;
    for (const [name, content] of Object.entries(after)) {
      if (!(name in before)) created.push(name);
      else if (before[name] !== content) plain = false;
    }
    const out = path.join(building, 'out');
    fs.mkdirSync(out);
    if (!plain || !created.includes('.beads')) {
      fs.writeFileSync(path.join(out, 'not-copyable'), 'init changed an existing file or made no .beads\n');
    } else {
      for (const name of created) fs.cpSync(path.join(work, name), path.join(out, 'files', name), { recursive: true });
      fs.writeFileSync(path.join(out, 'created.json'), JSON.stringify(created));
      // bd init commits the files it wrote into a repo that has a commit: replay that commit on copy.
      if (facts.hasCommits && git(['-C', work, 'rev-parse', 'HEAD']).trim() !== headBefore) {
        const message = git(['-C', work, 'log', '-1', '--format=%B']).trim();
        const files = git(['-C', work, 'show', '--name-only', '--format=', 'HEAD'])
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        fs.writeFileSync(path.join(out, 'commit.json'), JSON.stringify({ message, files }));
      }
      fs.writeFileSync(path.join(out, 'ready'), '1\n');
    }
    // A directory with neither marker is what a temp cleanup leaves: a finished template arrives whole, by rename.
    // Left in place it would refuse the rename below for ever, and every store would run the real init twice.
    if (!['ready', 'not-copyable'].some((m) => fs.existsSync(path.join(finalDir, m)))) {
      fs.rmSync(finalDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    }
    try {
      fs.renameSync(out, finalDir);
    } catch {
      /* another process won the race: its template is equivalent */
    }
  } finally {
    // Best effort: the template is already in place, and a scan of the just-written tree can hold a lock.
    try {
      runBd(['dolt', 'stop'], { cwd: work });
    } catch {
      /* no server */
    }
    try {
      fs.rmSync(building, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    } catch {
      /* leaves a build-* directory under the temp root; harmless */
    }
  }
  if (fs.existsSync(path.join(finalDir, 'ready'))) return finalDir;
  return null;
}

/*
 * `initStore(initArgs, { cwd, env })`: what `runBd(['init', ...initArgs], { cwd, env })` does, by
 * copying a prepared store. Returns `{ out, copied, prepared }`; `copied` is false when it fell back to
 * the real init, `prepared` is true for the one call that had to run the real init to build the template. `initArgs` are the arguments after `init`.
 */
function initStore(initArgs, opts = {}) {
  const cwd = opts.cwd || process.cwd();
  const copyable =
    !process.env.BW_NO_PREPARED_STORE &&
    !initArgs.some((a) => NOT_COPYABLE_FLAGS.includes(a) || /^--(server|external|stealth)/.test(a)) &&
    !fs.existsSync(path.join(cwd, '.beads')) &&
    !(opts.env && opts.env.BEADS_DIR);
  if (copyable) {
    const built = { value: false };
    const template = prepareTemplate(initArgs, gitFacts(cwd), opts, built);
    const prepared = built.value;
    if (template) {
      const created = JSON.parse(fs.readFileSync(path.join(template, 'created.json'), 'utf8'));
      for (const name of created) {
        fs.cpSync(path.join(template, 'files', name), path.join(cwd, name), { recursive: true });
      }
      const commitFile = path.join(template, 'commit.json');
      if (fs.existsSync(commitFile)) {
        const { message, files } = JSON.parse(fs.readFileSync(commitFile, 'utf8'));
        git(['add', '--force', '--', ...files], cwd);
        git(['commit', '-q', '-m', message, '--', ...files], cwd);
      }
      return { out: '', copied: true, prepared };
    }
  }
  return { ...realInit(initArgs, opts), copied: false };
}

module.exports = { initStore, realInit, tempRoot };
