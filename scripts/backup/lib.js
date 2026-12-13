'use strict';

/*
 * Backup library (bw-vbsy.16). One run makes, under `<dest>/<local timestamp>/`:
 *
 *   repo/            the whole repo folder, tracked, untracked and ignored, minus what can be rebuilt (REPO_EXCLUDES)
 *   repo.bundle      a git bundle of every ref (`git bundle create --all`: heads, remotes, tags, bead branches, refs/dolt/data)
 *   refs.txt         `<sha> <ref>` for every ref at bundle time, what verify compares the bundle against
 *   bead-store/      a fresh `bd backup sync` of the bead store
 *   beadweaver-home/ a copy of ~/.beadweaver minus what can be rebuilt (HOME_EXCLUDES)
 *   manifest.json    path, size and sha256 of every file copied, hashed from the bytes that were written
 *   record.json, RECORD.md   the dated record of what was copied where, with verify's result appended
 *
 * Verify reads each back: re-hashes every copied file against the manifest, verifies and clones the bundle and
 * compares its refs, and restores the bead store into a scratch folder and runs `bd list` there. Nothing here writes
 * to the live repo or the live bead store except one thing: `bd backup init` points the store's configured backup at
 * the new destination for the sync, and the previous destination is put back afterwards.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { Writable } = require('node:stream');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

/** Rebuildable, relative to the repo root, posix separators. `node_modules` is also excluded at any depth. */
const REPO_EXCLUDES = ['dist', 'out', 'coverage', '.vscode-test', '.stryker-tmp', '.beads/worktrees'];
const REPO_EXCLUDE_NAMES = ['node_modules'];
/** Rebuildable, relative to ~/.beadweaver: a python venv and a downloaded VS Code. */
const HOME_EXCLUDES = ['tts-venv', 'vscode-test-cache'];

const toPosix = (p) => p.split(path.sep).join('/');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function excluder(paths, names = []) {
  const set = new Set(paths);
  return (rel, name) => set.has(rel) || names.includes(name);
}

/** Every entry under `root` not excluded: `{rel, abs, kind: 'dir'|'file'|'link'}`, parents before children. */
async function* walk(root, isExcluded, rel = '') {
  let entries;
  try {
    entries = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (isExcluded(r, e.name)) continue;
    const abs = path.join(root, r);
    if (e.isSymbolicLink()) yield { rel: r, abs, kind: 'link' };
    else if (e.isDirectory()) {
      yield { rel: r, abs, kind: 'dir' };
      yield* walk(root, isExcluded, r);
    } else if (e.isFile()) yield { rel: r, abs, kind: 'file' };
  }
}

/** Copy one file, hashing the bytes as they are read, so the manifest holds what was written. */
async function copyHash(src, dst) {
  const h = crypto.createHash('sha256');
  let size = 0;
  const rs = fs.createReadStream(src);
  rs.on('data', (c) => {
    h.update(c);
    size += c.length;
  });
  await pipeline(rs, fs.createWriteStream(dst));
  return { size, sha256: h.digest('hex') };
}

async function hashFile(file) {
  const h = crypto.createHash('sha256');
  let size = 0;
  const rs = fs.createReadStream(file);
  rs.on('data', (c) => {
    h.update(c);
    size += c.length;
  });
  await pipeline(rs, new Writable({ write: (_c, _e, cb) => cb() }));
  return { size, sha256: h.digest('hex') };
}

/** A lock file held open by a running tool may refuse to be read; that is not a failed backup. */
const isVolatile = (rel, err) => err.code === 'ENOENT' || (/\.lock$/.test(rel) && ['EBUSY', 'EPERM', 'EACCES'].includes(err.code));

async function runPool(items, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: limit }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

/**
 * Copy `src` to `dst`. Returns `{files: [{path,size,sha256}], links: [{path,target}], dirs, bytes, skipped, failures}`;
 * `failures` is what could not be copied and makes the run fail, `skipped` is volatile lock files and vanished files.
 */
async function copyTree(src, dst, isExcluded, { concurrency = 8 } = {}) {
  const out = { files: [], links: [], dirs: [], bytes: 0, skipped: [], failures: [] };
  await fs.promises.mkdir(dst, { recursive: true });
  const fileEntries = [];
  for await (const e of walk(src, isExcluded)) {
    if (e.kind === 'dir') {
      out.dirs.push(e.rel);
      await fs.promises.mkdir(path.join(dst, e.rel), { recursive: true });
    } else if (e.kind === 'link') {
      try {
        out.links.push({ path: e.rel, target: await fs.promises.readlink(e.abs) });
      } catch (err) {
        out.failures.push({ path: e.rel, error: err.message });
      }
    } else fileEntries.push(e);
  }
  await runPool(fileEntries, concurrency, async (e) => {
    const to = path.join(dst, e.rel);
    try {
      const st = await fs.promises.stat(e.abs);
      const { size, sha256: digest } = await copyHash(e.abs, to);
      await fs.promises.utimes(to, st.atime, st.mtime);
      out.files.push({ path: e.rel, size, sha256: digest });
      out.bytes += size;
    } catch (err) {
      await fs.promises.rm(to, { force: true }); // a half-written copy must not look like a copied file
      (isVolatile(e.rel, err) ? out.skipped : out.failures).push({ path: e.rel, error: err.message });
    }
  });
  out.files.sort((a, b) => (a.path < b.path ? -1 : 1));
  return out;
}

/** Read a copy back against its manifest entries: missing, wrong size or hash, and files the manifest does not list. */
async function verifyTree(entries, dst, { concurrency = 8 } = {}) {
  const res = { checked: 0, missing: [], mismatched: [], extra: [] };
  await runPool(entries, concurrency, async (e) => {
    try {
      const got = await hashFile(path.join(dst, e.path));
      res.checked++;
      if (got.size !== e.size || got.sha256 !== e.sha256) res.mismatched.push(e.path);
    } catch (err) {
      if (err.code === 'ENOENT') res.missing.push(e.path);
      else res.mismatched.push(`${e.path} (${err.code})`);
    }
  });
  const known = new Set(entries.map((e) => e.path));
  for await (const e of walk(dst, () => false)) if (e.kind === 'file' && !known.has(e.rel)) res.extra.push(e.rel);
  return res;
}

// --- git ---------------------------------------------------------------------------------------------------------

function defaultGit(args, opts = {}) {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** `[{sha, ref}]` of every ref in the repo, plus HEAD, sorted by ref. */
function listRefs(repo, git = defaultGit) {
  const r = git(['-C', repo, 'for-each-ref', '--format=%(objectname) %(refname)']);
  if (r.status !== 0) throw new Error(`git for-each-ref failed: ${r.stderr.trim()}`);
  return r.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [sha, ref] = l.split(' ');
      return { sha, ref };
    })
    .sort((a, b) => (a.ref < b.ref ? -1 : 1));
}

function makeBundle(repo, file, git = defaultGit) {
  const refs = listRefs(repo, git);
  const r = git(['-C', repo, 'bundle', 'create', file, '--all']);
  if (r.status !== 0) throw new Error(`git bundle create failed: ${r.stderr.trim()}`);
  return { refs, bytes: fs.statSync(file).size };
}

/** Verify the bundle, clone it as a mirror into `scratch`, and check every recorded ref is there at the same sha. */
function verifyBundle(bundle, refs, scratch, git = defaultGit) {
  const problems = [];
  const v = git(['bundle', 'verify', bundle]);
  if (v.status !== 0) problems.push(`git bundle verify failed: ${v.stderr.trim()}`);
  const clone = path.join(scratch, 'bundle-clone.git');
  const c = git(['clone', '--mirror', '--quiet', bundle, clone]);
  if (c.status !== 0) {
    problems.push(`git clone from the bundle failed: ${c.stderr.trim()}`);
    return { ok: false, problems, refsChecked: 0 };
  }
  const have = new Map(listRefs(clone, git).map((r) => [r.ref, r.sha]));
  for (const { ref, sha } of refs) {
    if (!have.has(ref)) problems.push(`ref ${ref} is not in the clone`);
    else if (have.get(ref) !== sha) problems.push(`ref ${ref} is ${have.get(ref)} in the clone, was ${sha}`);
  }
  return { ok: problems.length === 0, problems, refsChecked: refs.length };
}

// --- bead store ----------------------------------------------------------------------------------------------------

function defaultBd(args, opts = {}) {
  const { bdSpawn } = require('../real-bd.js');
  const r = bdSpawn(args, { maxBuffer: 1 << 28, ...opts });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

const fileUrl = (p) => `file://${p}`;
const fromFileUrl = (u) => u.replace(/^file:\/\//, '');

/** `fsLike` is the one thing read here (`readFileSync`); a unit test passes an in-memory one so no real path is touched (bw-fmsy). */
function readConfiguredBackup(repo, fsLike = fs) {
  try {
    return JSON.parse(fsLike.readFileSync(path.join(repo, '.beads', 'dolt-backup.json'), 'utf8')).backup_url;
  } catch {
    return undefined;
  }
}

/** Issue count by `bd list --all`, in `cwd`. */
function countIssues(bd, cwd, env) {
  const r = bd(['list', '--all', '--limit', '0', '--json'], { cwd, env });
  if (r.status !== 0) throw new Error(`bd list failed: ${(r.stderr || r.stdout).trim()}`);
  return JSON.parse(r.stdout).length;
}

/** Sync the live store to `storeDest`, then put the previously configured backup destination back. */
function backupStore(repo, storeDest, bd = defaultBd, fsLike = fs) {
  const previous = readConfiguredBackup(repo, fsLike);
  const run = (args) => {
    const r = bd(args, { cwd: repo });
    if (r.status !== 0) throw new Error(`bd ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`);
    return r;
  };
  let restoredPrevious = null;
  try {
    run(['backup', 'init', storeDest]);
    run(['backup', 'sync']);
  } finally {
    if (previous) {
      const r = bd(['backup', 'init', fromFileUrl(previous)], { cwd: repo });
      restoredPrevious = r.status === 0;
    }
  }
  return { path: storeDest, issueCount: countIssues(bd, repo), previousDestination: previous ?? null, restoredPrevious };
}

/** Restore the backup into a scratch folder (a throwaway git repo with its own store) and read it with `bd list`. */
function verifyStore(storeDest, expectedCount, scratch, prefix = 'bw', bd = defaultBd) {
  const dir = path.join(scratch, 'store-restore');
  fs.mkdirSync(dir, { recursive: true });
  const env = { ...process.env };
  for (const k of ['BEADS_DIR', 'BEADS_DB', 'BD_DB']) delete env[k];
  const step = (cmd, args, opts = {}) => (cmd === 'git' ? defaultGit(args, { cwd: dir, env }) : bd(args, { cwd: dir, env, ...opts }));
  const problems = [];
  for (const [cmd, args] of [
    ['git', ['init', '-q']],
    ['bd', ['init', '--non-interactive', '-p', prefix, '--quiet']],
    ['bd', ['backup', 'restore', '--force', storeDest]],
  ]) {
    const r = step(cmd, args);
    if (r.status !== 0) return { ok: false, problems: [`${cmd} ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`], issueCount: 0 };
  }
  let count = 0;
  try {
    count = countIssues(bd, dir, env);
  } catch (err) {
    problems.push(err.message);
  }
  if (!problems.length && count < expectedCount) problems.push(`restored store lists ${count} issues, the live store had ${expectedCount}`);
  return { ok: problems.length === 0, problems, issueCount: count };
}

// --- one run -------------------------------------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
/** `2026-12-05_21-30-00`, in the machine's local zone. */
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

/** The nearest existing ancestor's device id, so two paths on one disk compare equal. */
function deviceOf(p) {
  let cur = path.resolve(p);
  while (!fs.existsSync(cur)) cur = path.dirname(cur);
  return fs.statSync(cur).dev;
}

/** Throws if `dest` is inside the repo or on the repo's disk (unless `allowSameDisk`). */
function checkDestination(repo, dest, allowSameDisk = false) {
  const rel = path.relative(path.resolve(repo), path.resolve(dest));
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw new Error(`destination ${dest} is inside the repo ${repo}`);
  if (!allowSameDisk && deviceOf(repo) === deviceOf(dest)) {
    throw new Error(`destination ${dest} is on the same disk as the repo ${repo}; a backup there does not survive the disk. Pick another drive.`);
  }
}

/** Bead worktrees are not copied; list them and whether they hold uncommitted work, which git alone would not save. */
function listWorktrees(repo, git = defaultGit) {
  const r = git(['-C', repo, 'worktree', 'list', '--porcelain']);
  if (r.status !== 0) return [];
  const dirs = r.stdout.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
  // Compared by real path (bw-fuyk): git prints /private/var/... for a repo a macOS temp folder names /var/...
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const repoReal = real(repo);
  return dirs
    .filter((d) => fs.existsSync(d) && real(d) !== repoReal)
    .map((d) => ({ path: d, dirty: git(['-C', d, 'status', '--porcelain']).stdout.trim().length > 0 }));
}

/** Make the backup. Returns the record (also written to `<out>/record.json` and `RECORD.md`). */
async function runBackup({ repo, dest, home = path.join(os.homedir(), '.beadweaver'), allowSameDisk = false, now = new Date(), git = defaultGit, bd = defaultBd, log = () => {} }) {
  checkDestination(repo, dest, allowSameDisk);
  const out = path.join(dest, stamp(now));
  if (fs.existsSync(out)) throw new Error(`${out} already exists; wait a second and run again`);
  fs.mkdirSync(out, { recursive: true });
  const started = Date.now();
  const record = { startedAt: now.toISOString(), localTime: stamp(now), repo, home, out, steps: {} };

  log('copying the repo folder');
  const repoCopy = await copyTree(repo, path.join(out, 'repo'), excluder(REPO_EXCLUDES, REPO_EXCLUDE_NAMES));
  log('copying ~/.beadweaver');
  const homeCopy = fs.existsSync(home) ? await copyTree(home, path.join(out, 'beadweaver-home'), excluder(HOME_EXCLUDES)) : { files: [], links: [], dirs: [], bytes: 0, skipped: [], failures: [] };
  fs.writeFileSync(
    path.join(out, 'manifest.json'),
    JSON.stringify({ repo: { files: repoCopy.files, links: repoCopy.links, dirs: repoCopy.dirs }, home: { files: homeCopy.files, links: homeCopy.links, dirs: homeCopy.dirs } }),
  );
  record.steps.repoCopy = { files: repoCopy.files.length, bytes: repoCopy.bytes, excluded: [...REPO_EXCLUDES, ...REPO_EXCLUDE_NAMES.map((n) => `**/${n}`)], skipped: repoCopy.skipped, failures: repoCopy.failures };
  record.steps.homeCopy = { files: homeCopy.files.length, bytes: homeCopy.bytes, excluded: HOME_EXCLUDES, skipped: homeCopy.skipped, failures: homeCopy.failures };
  record.worktreesNotCopied = listWorktrees(repo, git);

  log('bundling every git ref');
  const bundle = makeBundle(repo, path.join(out, 'repo.bundle'), git);
  fs.writeFileSync(path.join(out, 'refs.txt'), bundle.refs.map((r) => `${r.sha} ${r.ref}`).join('\n') + '\n');
  record.steps.bundle = { refs: bundle.refs.length, bytes: bundle.bytes };

  log('backing up the bead store');
  record.steps.beadStore = backupStore(repo, path.join(out, 'bead-store'), bd);

  record.finishedAt = new Date().toISOString();
  record.seconds = Math.round((Date.now() - started) / 1000);
  record.ok = repoCopy.failures.length === 0 && homeCopy.failures.length === 0;
  writeRecord(out, record);
  return record;
}

/** Read a backup folder back. Returns `{ok, ...per step}` and appends it to the record. */
async function runVerify({ out, prefix = 'bw', git = defaultGit, bd = defaultBd, log = () => {} }) {
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  const record = JSON.parse(fs.readFileSync(path.join(out, 'record.json'), 'utf8'));
  const scratch = tempWorkspace('bw-backup-verify-');
  const res = {};
  try {
    log('re-reading the repo copy');
    res.repoCopy = await verifyTree(manifest.repo.files, path.join(out, 'repo'));
    log('re-reading the ~/.beadweaver copy');
    res.homeCopy = await verifyTree(manifest.home.files, path.join(out, 'beadweaver-home'));
    log('cloning from the bundle');
    const refs = fs
      .readFileSync(path.join(out, 'refs.txt'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [sha, ref] = l.split(' ');
        return { sha, ref };
      });
    res.bundle = verifyBundle(path.join(out, 'repo.bundle'), refs, scratch, git);
    log('restoring the bead store in a scratch folder');
    res.beadStore = verifyStore(path.join(out, 'bead-store'), record.steps.beadStore.issueCount, scratch, prefix, bd);
  } finally {
    removeTempWorkspace(scratch);
  }
  const treeOk = (t) => t.missing.length === 0 && t.mismatched.length === 0 && t.extra.length === 0;
  res.ok = treeOk(res.repoCopy) && treeOk(res.homeCopy) && res.bundle.ok && res.beadStore.ok && record.ok !== false;
  record.verify = { at: new Date().toISOString(), ...res };
  writeRecord(out, record);
  return record.verify;
}

const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

function writeRecord(out, r) {
  fs.writeFileSync(path.join(out, 'record.json'), JSON.stringify(r, null, 2));
  const s = r.steps;
  const lines = [
    `# Backup ${r.localTime}`,
    '',
    `- Repo: \`${r.repo}\` copied to \`${path.join(r.out, 'repo')}\`: ${s.repoCopy.files} files, ${mb(s.repoCopy.bytes)}; left out: ${s.repoCopy.excluded.join(', ')}`,
    `- Git bundle: \`${path.join(r.out, 'repo.bundle')}\`: ${s.bundle.refs} refs, ${mb(s.bundle.bytes)} (ref list in refs.txt)`,
    `- Bead store: \`${s.beadStore.path}\`: ${s.beadStore.issueCount} issues; configured backup was ${s.beadStore.previousDestination ?? 'none'}, ${s.beadStore.restoredPrevious === null ? 'nothing to put back' : s.beadStore.restoredPrevious ? 'put back' : 'NOT put back: run bd backup init yourself'}`,
    `- ~/.beadweaver: \`${r.home}\` copied to \`${path.join(r.out, 'beadweaver-home')}\`: ${s.homeCopy.files} files, ${mb(s.homeCopy.bytes)}`,
    `- Took ${r.seconds} s, finished ${r.finishedAt}`,
  ];
  const bad = [...s.repoCopy.failures, ...s.homeCopy.failures];
  if (bad.length) lines.push('', `## Not copied (${bad.length})`, ...bad.slice(0, 50).map((f) => `- ${f.path}: ${f.error}`));
  const skipped = s.repoCopy.skipped.length + s.homeCopy.skipped.length;
  if (skipped) lines.push('', `${skipped} lock or vanished files skipped.`);
  const dirty = (r.worktreesNotCopied ?? []).filter((w) => w.dirty);
  if (r.worktreesNotCopied?.length) {
    lines.push('', `## Bead worktrees not copied (${r.worktreesNotCopied.length}); ${dirty.length} hold uncommitted work`, ...r.worktreesNotCopied.map((w) => `- ${w.path}${w.dirty ? ' (UNCOMMITTED WORK, not backed up)' : ''}`));
  }
  if (r.verify) {
    const v = r.verify;
    const t = (x) => `${x.checked} read back, ${x.missing.length} missing, ${x.mismatched.length} differ, ${x.extra.length} extra`;
    lines.push(
      '',
      `## Verified ${v.at}: ${v.ok ? 'PASS' : 'FAIL'}`,
      `- Repo copy: ${t(v.repoCopy)}`,
      `- ~/.beadweaver copy: ${t(v.homeCopy)}`,
      `- Bundle: ${v.bundle.ok ? `verified, cloned, ${v.bundle.refsChecked} refs match` : v.bundle.problems.join('; ')}`,
      `- Bead store: ${v.beadStore.ok ? `restored in a scratch folder, bd list shows ${v.beadStore.issueCount} issues` : v.beadStore.problems.join('; ')}`,
    );
  }
  fs.writeFileSync(path.join(out, 'RECORD.md'), lines.join('\n') + '\n');
}

module.exports = {
  REPO_EXCLUDES,
  HOME_EXCLUDES,
  sha256,
  excluder,
  walk,
  copyTree,
  verifyTree,
  listRefs,
  makeBundle,
  verifyBundle,
  backupStore,
  verifyStore,
  checkDestination,
  stamp,
  runBackup,
  runVerify,
  toPosix,
};
