#!/usr/bin/env node
'use strict';
/*
 * What changed outside a session's worktree (bw-dhns.1; docs/design/conventions.md "Changes outside the worktree").
 * A baseline is recorded at launch (the dispatcher) or claim (bd-claim.js) under `<BEADWEAVER_HOME>/baselines/`, never
 * in the bead store; Verify compares against it. It finds and records, it refuses nothing. A state comparison says what
 * changed, not who changed it.
 *
 *   node outside-changes.js record <bead> <worktree> [session]
 */
const { execFile, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const sync = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

/** Beadweaver's own throwaway checkouts (verify, land, revert): they come and go while a session runs. */
const TEMP_CHECKOUT = /^bw-(verify|land|batch|baseline|revert|catchup)-/;
/** What bd and the user's own programs rewrite all the time, in `.beads/` and the home folder. */
const BEADS_CHURN = /\.(jsonl|log|lock|pid|port|activity)$|state\.json$|^last-touched$|^dolt-server|^\.local_version$/;
const HOME_CHURN = /^ntuser\.|^\.claude\.json|history$|^\.lesshst$|^_lesshst$|^\.viminfo$/i;
const CLAUDE_SURFACE = ['settings.json', 'settings.local.json', 'CLAUDE.md', 'hooks', 'commands', 'skills', 'agents'];
const HASH_LIMIT = 5 * 1024 * 1024;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Claude Code's skill sync rewrites these in `skills/synced/<account>/` while sessions run (bw-hmgp). Only at that depth,
 * and never the skills or `manifest.json` beside them, which sessions load.
 */
function syncBookkeeping(claudeDir, file) {
  const [account, name, ...inside] = path.relative(path.join(claudeDir, 'skills', 'synced'), file).split(path.sep);
  if (account === '..' || name === undefined) return false;
  return name === '.staging' || (inside.length === 0 && (name === '.last-complete-round' || /^manifest\.json\.tmp(\.\w+)?$/.test(name)));
}

/**
 * Claude Code deletes what its skill sync moved to `skills/.trash/` once it is old enough, from whichever session gets
 * there (bw-ahbh). Nothing there is loaded, so a removal is let through; a new or changed file there is still listed.
 */
const removedFromTrash = (claudeDir, file, after) => !(file in after.files) && within(path.join(claudeDir, 'skills', '.trash'), file);

const syncedRoot = (claudeDir) => path.join(claudeDir, 'skills', 'synced');

/** One account's `manifest.json` as `{ rest, skills: name -> { updatedAt, sig } }`; null when it does not parse. */
async function manifestOf(bucket) {
  try {
    const { skills, lastUpdated, ...rest } = JSON.parse(await fs.readFile(path.join(bucket, 'manifest.json'), 'utf8'));
    return {
      rest: hash(JSON.stringify(rest)),
      skills: Object.fromEntries(skills.map((s) => [s.name, { updatedAt: s.updatedAt, sig: hash(JSON.stringify(s)) }])),
    };
  } catch {
    return null;
  }
}

/** The manifest of every account the sync has a folder for, by folder name. */
async function syncedManifests(claudeDir) {
  const root = syncedRoot(claudeDir);
  const names = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const buckets = names.filter((n) => !n.isFile()).map((n) => n.name);
  return Object.fromEntries(await Promise.all(buckets.map(async (b) => [b, await manifestOf(path.join(root, b))])));
}

/**
 * What the Claude app's skill sync recorded between two captures (bw-agnp): the files of a skill whose manifest entry
 * got another `updatedAt`, came or went; a `manifest.json` that differs only by such entries and its own stamp; and a
 * new file in the skills trash holding what one of those files held. A change no manifest records stays listed. A
 * session that rewrites the manifest too is not seen: nothing in it says who wrote.
 */
function syncedBySync(claudeDir, before, after) {
  const changed = new Set();
  const manifests = new Set();
  for (const [account, now] of Object.entries(after.synced ?? {})) {
    // A baseline from before the manifests were recorded explains nothing; an account with no folder then had no skills.
    const was = before.synced && (account in before.synced ? before.synced[account] : { rest: now?.rest, skills: {} });
    if (!was || !now) continue;
    let explained = was.rest === now.rest;
    for (const name of new Set([...Object.keys(was.skills), ...Object.keys(now.skills)])) {
      if (was.skills[name]?.updatedAt !== now.skills[name]?.updatedAt) changed.add(path.join(account, name));
      else if (was.skills[name].sig !== now.skills[name].sig) explained = false;
    }
    if (explained) manifests.add(path.join(account, 'manifest.json'));
  }
  const inSkill = (file) => {
    const [account, name, ...inside] = path.relative(syncedRoot(claudeDir), file).split(path.sep);
    return inside.length > 0 && changed.has(path.join(account, name));
  };
  const moved = new Set(Object.entries(before.files).filter(([file]) => inSkill(file)).map(([, sig]) => sig));
  const trash = path.join(claudeDir, 'skills', '.trash');
  return (file) =>
    inSkill(file) ||
    manifests.has(path.relative(syncedRoot(claudeDir), file)) ||
    (!(file in before.files) && within(trash, file) && moved.has(after.files[file]));
}

/** Where the machine keeps things. Every field can be handed in, so a test never touches the real home. */
function places(env = process.env, home = os.homedir()) {
  return {
    home,
    claudeDir: env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    beadweaverHome: env.BEADWEAVER_HOME || path.join(home, '.beadweaver'),
  };
}

const git = (cwd, args) =>
  new Promise((resolve, reject) => {
    execFile('git', ['--no-optional-locks', ...args], { cwd, maxBuffer: 1 << 28, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });

const real = async (p) => {
  try {
    return await fs.realpath(p);
  } catch {
    return path.resolve(p);
  }
};

const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const within = (dir, p) => {
  const rel = path.relative(dir, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

const hash = (data) => crypto.createHash('sha1').update(data).digest('hex');

/** A file's content as one short string; `gone` when it is not there. */
async function signature(file, edit) {
  try {
    const st = await fs.stat(file);
    if (st.isDirectory()) return 'dir';
    if (st.size > HASH_LIMIT) return `${st.size}:${st.mtimeMs}`;
    const data = await fs.readFile(file);
    return hash(edit ? edit(data.toString('utf8')) : data);
  } catch {
    return 'gone';
  }
}

/*
 * Beadweaver's own writes (bw-hsaj). The writer notes each file's state before and after; a difference those notes lead
 * through, step by step from the baseline, is not the session's. Only Beadweaver's processes record: the extension for
 * settings files, `npm run promote` for the kit. Never a script a session runs (set-gate-commands), or it would clear itself.
 * A change by anyone else breaks the chain, so a later recorded write over it does not hide it.
 */
const writesFile = (beadweaverHome) => path.join(beadweaverHome, 'own-writes.jsonl');

/** `signature`, without waiting: the writers are synchronous. */
function signatureNow(file) {
  try {
    const st = sync.statSync(file);
    if (st.isDirectory()) return 'dir';
    return st.size > HASH_LIMIT ? `${st.size}:${st.mtimeMs}` : hash(sync.readFileSync(file));
  } catch {
    return 'gone';
  }
}

/** One spelling per file, whichever way the writer and the comparison name it. */
function fileKey(file) {
  let dir = path.dirname(file);
  try {
    dir = sync.realpathSync.native(dir);
  } catch {
    /* not there: as given */
  }
  const key = path.join(dir, path.basename(file));
  return process.platform === 'win32' ? key.toLowerCase() : key;
}

/** In a checkout, a file git calls unchanged is `clean`: a baseline holds no content for it. */
function stateNow(file, checkout) {
  if (checkout) {
    try {
      const args = ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=all', '--', file];
      if (execFileSync('git', args, { cwd: checkout, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }) === '') return 'clean';
    } catch {
      /* not a checkout: by content */
    }
  }
  return signatureNow(file);
}

/**
 * Call before writing `files`, and what it returns after. `checkout`: the repo the files are in, if any. A note that
 * cannot be written fails nothing: the change is then listed.
 * @param {{ beadweaverHome: string, files: string[], checkout?: string }} what
 * @returns {() => void}
 */
function beginWrite({ beadweaverHome, files, checkout }) {
  const before = files.map((file) => stateNow(file, checkout));
  return () => {
    const at = Date.now();
    const notes = files
      .map((file, i) => ({ at, file: fileKey(file), from: before[i], to: stateNow(file, checkout) }))
      .filter((n) => n.from !== n.to);
    try {
      if (notes.length > 0) {
        sync.mkdirSync(beadweaverHome, { recursive: true });
        sync.appendFileSync(writesFile(beadweaverHome), notes.map((n) => `${JSON.stringify(n)}\n`).join(''));
      }
    } catch {
      /* see above */
    }
  };
}

/**
 * `beginWrite` around `write`.
 * @template T
 * @param {{ beadweaverHome: string, files: string[], checkout?: string }} what
 * @param {() => T} write
 * @returns {T}
 */
function recordingWrites(what, write) {
  const done = beginWrite(what);
  try {
    return write();
  } finally {
    done();
  }
}

async function readWrites(beadweaverHome) {
  let text = '';
  try {
    text = await fs.readFile(writesFile(beadweaverHome), 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

/** Whether the writes noted since `since` take `file` from state `from` to state `to`. */
function ownWrites(writes, since) {
  return (file, from, to) => {
    const key = fileKey(file);
    let state = from;
    let took = false;
    for (const w of writes) {
      if (w.file !== key || w.at < since || w.from !== state) continue;
      state = w.to;
      took = true;
    }
    return took && state === to;
  };
}

/**
 * Adds the files under `dir` to `into`. `keep(name, isDirectory, path)` filters; `deep: false` takes only the files
 * directly in `dir`. Links are followed (a skills folder is often one), each real folder once.
 * @param {Record<string, string>} into
 * @param {string} dir
 * @param {{ keep?: (name: string, isDirectory: boolean, file: string) => boolean, deep?: boolean, seen?: Set<string> }} [options]
 */
async function walk(into, dir, { keep = () => true, deep = true, seen = new Set() } = {}) {
  let names;
  try {
    const key = await real(dir);
    if (seen.has(key)) return;
    seen.add(key);
    names = await fs.readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const file = path.join(dir, name);
    let st;
    try {
      st = await fs.stat(file);
    } catch {
      continue;
    }
    if (!keep(name, st.isDirectory(), file)) continue;
    if (!st.isDirectory()) into[file] = await signature(file);
    else if (deep) await walk(into, file, { keep, deep, seen });
  }
}

/** The working-tree status of one checkout: repo-relative path -> status code and content. */
async function statusOf(dir, skip) {
  const out = await git(dir, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all']);
  const status = {};
  for (const entry of out.split('\0')) {
    if (entry.length < 4) continue;
    const rel = entry.slice(3);
    if (skip(rel)) continue;
    status[rel] = `${entry.slice(0, 2)}:${await signature(path.join(dir, rel))}`;
  }
  return status;
}

async function worktreesOf(cwd) {
  const out = await git(cwd, ['worktree', 'list', '--porcelain']);
  const dirs = out.split(/\r?\n/).filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  return Promise.all(dirs.map(real));
}

/** `dir`, or its nearest folder that exists: a manual claim may make the worktree only at the first edit. */
async function existing(dir) {
  let at = path.resolve(dir);
  for (;;) {
    try {
      await fs.stat(at);
      return at;
    } catch {
      if (path.dirname(at) === at) return at;
      at = path.dirname(at);
    }
  }
}

/** The state of everything protected, seen from the bead worktree `worktree`. */
async function capture({ worktree, home, claudeDir, beadweaverHome }) {
  const own = await real(worktree);
  const [main, ...others] = await worktreesOf(await existing(own));
  const checkouts = {};
  const read = async (dir, skip) => {
    try {
      const head = (await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD'])).trim();
      checkouts[dir] = { head, status: await statusOf(dir, skip) };
    } catch {
      /* a worktree whose folder is gone or broken has no state to compare */
    }
  };
  const watched = [main, ...others].filter((d) => !same(d, own) && !(TEMP_CHECKOUT.test(path.basename(d)) && within(os.tmpdir(), d)));
  await Promise.all(watched.map((d) => read(d, d === main ? (rel) => rel.startsWith('.beads/') : () => false)));

  /** @type {Record<string, string>} */
  const files = {};
  const gitDir = path.resolve(main, (await git(main, ['rev-parse', '--git-common-dir'])).trim());
  // Branch sections come and go as Beadweaver makes and deletes bead branches.
  files[path.join(gitDir, 'config')] = await signature(path.join(gitDir, 'config'), (t) => t.replace(/^\[branch [^\n]*\n(?:[ \t][^\n]*\n?)*/gm, ''));
  await walk(files, path.join(gitDir, 'hooks'));
  await walk(files, path.join(gitDir, 'info'), { keep: (n) => n !== 'refs' });
  const beads = path.join(main, '.beads');
  await walk(files, beads, { deep: false, keep: (n) => !BEADS_CHURN.test(n) });
  await walk(files, path.join(beads, 'hooks'));
  for (const name of CLAUDE_SURFACE) {
    const target = path.join(claudeDir, name);
    const sig = await signature(target);
    if (sig === 'dir') await walk(files, target, { keep: (_n, _isDir, file) => !syncBookkeeping(claudeDir, file) });
    else files[target] = sig;
  }
  await walk(files, path.join(beadweaverHome, 'projects'), { keep: (n, isDir) => (isDir ? !['.beads', '.git', 'node_modules'].includes(n) : !/\.(jsonl|log|lock)$/.test(n)) });
  await walk(files, home, { deep: false, keep: (n) => !HOME_CHURN.test(n) });
  return { repo: main, own, checkouts, files, synced: await syncedManifests(claudeDir) };
}

/** The commits each moved checkout gained (or, for a rewind, the files that differ). */
async function movedCommits(before, after) {
  /** @type {Record<string, { sha: string, files: string[], rewound?: boolean }[]>} */
  const commits = {};
  // Names as `status -z` gives them, not octal-escaped, so the two can be matched.
  const plain = ['-c', 'core.quotepath=false'];
  for (const [dir, was] of Object.entries(before.checkouts)) {
    const now = after.checkouts[dir];
    if (!now || now.head === was.head) continue;
    try {
      const out = await git(dir, [...plain, 'log','--format=%x01%H', '--name-only', '--no-renames', '--cc', `${was.head}..${now.head}`]);
      commits[dir] = out
        .split('\x01')
        .filter((b) => b.trim() !== '')
        .map((block) => {
          const [sha, ...files] = block.split(/\r?\n/).filter(Boolean);
          return { sha, files };
        });
      if (commits[dir].length === 0) {
        const files = (await git(dir, [...plain, 'diff','--name-only', '--no-renames', was.head, now.head])).split(/\r?\n/).filter(Boolean);
        commits[dir] = [{ sha: now.head, files, rewound: true }];
      }
    } catch {
      commits[dir] = [{ sha: now.head, files: [] }];
    }
  }
  return commits;
}

/** The commits among `commits` the merge queue has landed: those reachable from `refs/beadweaver/<main|master>`. */
async function landedCommits(repo, commits) {
  const shas = Object.values(commits).flat().filter((c) => !c.rewound).map((c) => c.sha);
  const landed = new Set();
  for (const ref of ['refs/beadweaver/main', 'refs/beadweaver/master']) {
    for (const sha of shas) {
      try {
        await git(repo, ['merge-base', '--is-ancestor', sha, ref]);
        landed.add(sha);
      } catch {
        /* not on this ref */
      }
    }
  }
  return landed;
}

/**
 * The paths that differ between two captures, absolute; a folder ends in '/'. Pure. `commits`: what each moved checkout
 * gained; `landed`: the commits the merge queue landed, which explain their own changes; `live`: worktrees whose own
 * session ran meanwhile, left out; `wrote`: Beadweaver's own writes account for that change (`ownWrites`).
 * @param {any} before
 * @param {any} after
 * @param {{ commits?: Record<string, { sha: string, files: string[] }[]>, landed?: Set<string>, live?: string[], wrote?: (file: string, from: string, to: string) => boolean }} [explained]
 */
function compare(before, after, { commits = {}, landed = new Set(), live = [], wrote = () => false } = {}) {
  const found = new Set();
  const skipped = (p) => live.some((dir) => within(dir, p));
  const add = (p) => {
    if (!skipped(p)) found.add(p);
  };
  for (const [dir, was] of Object.entries(before.checkouts)) {
    if (skipped(dir)) continue;
    const now = after.checkouts[dir];
    if (!now) {
      // A clean bead worktree is removed once its bead has landed or been set aside; one with changes in it was lost work.
      if (Object.keys(was.status).length > 0) found.add(`${dir}/`);
      continue;
    }
    // A landed commit can make an untracked or modified file tracked and clean: it has no status entry any more
    // (bw-jhbt). Anything written over it since shows as an entry, or as a commit that is not landed.
    const settled = new Set((commits[dir] ?? []).filter((c) => landed.has(c.sha)).flatMap((c) => c.files));
    for (const rel of new Set([...Object.keys(was.status), ...Object.keys(now.status)])) {
      if (was.status[rel] === now.status[rel] || (now.status[rel] === undefined && settled.has(rel))) continue;
      // An entry is `XY:signature`; none means unchanged against HEAD.
      if (wrote(path.join(dir, rel), was.status[rel]?.slice(3) ?? 'clean', now.status[rel]?.slice(3) ?? 'clean')) continue;
      add(path.join(dir, rel));
    }
    for (const c of commits[dir] ?? []) {
      if (!landed.has(c.sha)) for (const rel of c.files) add(path.join(dir, rel));
    }
  }
  for (const file of new Set([...Object.keys(before.files), ...Object.keys(after.files)])) {
    const [from, to] = [before.files[file] ?? 'gone', after.files[file] ?? 'gone'];
    if (from !== to && !wrote(file, from, to)) add(file);
  }
  return [...found].sort();
}

/**
 * `capture` again and compare: the paths written since `before`.
 * @param {string[]} [live]
 * @param {number} [since] when the baseline was taken: only Beadweaver's writes from then on count
 */
async function changesSince(before, at, live = [], since = 0) {
  const after = await capture({ worktree: before.own, ...at });
  const commits = await movedCommits(before, after);
  const bySync = syncedBySync(at.claudeDir, before, after);
  const unexplained = (files) => Object.fromEntries(Object.entries(files).filter(([file]) => !bySync(file)));
  // A baseline recorded before a file counted as bookkeeping still holds it, which would read as removed.
  const files = Object.fromEntries(
    Object.entries(unexplained(before.files)).filter(([file]) => !syncBookkeeping(at.claudeDir, file) && !removedFromTrash(at.claudeDir, file, after)),
  );
  const wrote = ownWrites(await readWrites(at.beadweaverHome), since);
  return compare({ ...before, files }, { ...after, files: unexplained(after.files) }, { commits, landed: await landedCommits(before.repo, commits), live, wrote });
}

const repoKey = (repo) => hash(process.platform === 'win32' ? repo.toLowerCase() : repo).slice(0, 12);
const folderOf = async (worktree, beadweaverHome) => path.join(beadweaverHome, 'baselines', repoKey((await worktreesOf(await existing(worktree)))[0]));
const recordFile = (folder, bead) => path.join(folder, `${bead.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
const readJson = async (file) => {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return undefined;
  }
};
const writeJson = async (file, value) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(`${file}.tmp`, JSON.stringify(value));
  await fs.rename(`${file}.tmp`, file);
};

/**
 * Records the baseline for `bead`. `keep`: leave a record already there (a relaunch, or the same session claiming
 * again), since what the bead's sessions changed is measured from the first of them.
 */
async function recordBaseline({ bead, worktree, session, keep = false, now = Date.now, ...at }) {
  const where = { ...places(), ...at };
  const file = recordFile(await folderOf(worktree, where.beadweaverHome), bead);
  const had = await readJson(file);
  if (had && (keep || (session !== undefined && had.session === session))) return;
  const startedAt = now();
  const state = await capture({ worktree, ...where });
  await writeJson(file, { bead, session, startedAt, state });
  await prune(path.dirname(file), startedAt - KEEP_MS);
  await pruneWrites(where.beadweaverHome, startedAt - KEEP_MS);
}

/** Notes older than any baseline still kept are dead weight. */
async function pruneWrites(beadweaverHome, olderThan) {
  const writes = await readWrites(beadweaverHome);
  if (!writes.some((w) => w.at < olderThan)) return;
  await fs.writeFile(writesFile(beadweaverHome), writes.filter((w) => w.at >= olderThan).map((w) => `${JSON.stringify(w)}\n`).join(''));
}

/** A record is most of a megabyte on a real machine; a bead still unmerged after this long is compared no more. */
async function prune(folder, olderThan) {
  for (const name of await fs.readdir(folder)) {
    const file = path.join(folder, name);
    const r = await readJson(file);
    if (r && Math.max(r.startedAt, r.endedAt ?? 0) < olderThan) await fs.rm(file, { force: true });
  }
}

/** @type {(bead: string, session?: string) => boolean} */
const neverLive = () => false;

/**
 * What changed outside `bead`'s worktree since its baseline: `{ since, paths, others }`, or undefined with no baseline.
 * `others`: the other beads whose sessions ran meanwhile. `isLive(bead, session)`: that session is running now.
 */
async function outsideChanges({ bead, worktree, isLive = neverLive, now = Date.now, ...at }) {
  const where = { ...places(), ...at };
  const folder = await folderOf(worktree, where.beadweaverHome);
  const file = recordFile(folder, bead);
  const mine = await readJson(file);
  if (!mine) return undefined;
  const names = await fs.readdir(folder);
  const others = (await Promise.all(names.filter((n) => n.endsWith('.json')).map((n) => readJson(path.join(folder, n))))).filter(
    (r) => r && r.bead !== bead && (r.startedAt >= mine.startedAt || (r.endedAt ?? 0) >= mine.startedAt || isLive(r.bead, r.session)),
  );
  const paths = await changesSince(mine.state, where, others.map((r) => r.state.own), mine.startedAt);
  await writeJson(file, { ...mine, endedAt: now() });
  return { since: new Date(mine.startedAt).toISOString(), paths, others: others.map((r) => r.bead).sort() };
}

module.exports = { places, capture, compare, changesSince, recordBaseline, outsideChanges, beginWrite, recordingWrites };

if (require.main === module) {
  const [verb, bead, worktree, session] = process.argv.slice(2);
  if (verb !== 'record' || !bead || !worktree) {
    process.stderr.write('Usage: node outside-changes.js record <bead> <worktree> [session]\n');
    process.exit(1);
  }
  recordBaseline({ bead, worktree, session }).catch((e) => {
    process.stderr.write(`no baseline recorded: ${e.message}\n`);
    process.exit(1);
  });
}
