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
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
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
  return { repo: main, own, checkouts, files };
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
 * session ran meanwhile, left out.
 * @param {any} before
 * @param {any} after
 * @param {{ commits?: Record<string, { sha: string, files: string[] }[]>, landed?: Set<string>, live?: string[] }} [explained]
 */
function compare(before, after, { commits = {}, landed = new Set(), live = [] } = {}) {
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
      add(path.join(dir, rel));
    }
    for (const c of commits[dir] ?? []) {
      if (!landed.has(c.sha)) for (const rel of c.files) add(path.join(dir, rel));
    }
  }
  for (const file of new Set([...Object.keys(before.files), ...Object.keys(after.files)])) {
    if ((before.files[file] ?? 'gone') !== (after.files[file] ?? 'gone')) add(file);
  }
  return [...found].sort();
}

/**
 * `capture` again and compare: the paths written since `before`.
 * @param {string[]} [live]
 */
async function changesSince(before, at, live = []) {
  const after = await capture({ worktree: before.own, ...at });
  const commits = await movedCommits(before, after);
  // A baseline recorded before a file counted as bookkeeping still holds it, which would read as removed.
  const files = Object.fromEntries(
    Object.entries(before.files).filter(([file]) => !syncBookkeeping(at.claudeDir, file) && !removedFromTrash(at.claudeDir, file, after)),
  );
  return compare({ ...before, files }, after, { commits, landed: await landedCommits(before.repo, commits), live });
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
  const paths = await changesSince(mine.state, where, others.map((r) => r.state.own));
  await writeJson(file, { ...mine, endedAt: now() });
  return { since: new Date(mine.startedAt).toISOString(), paths, others: others.map((r) => r.bead).sort() };
}

module.exports = { places, capture, compare, changesSince, recordBaseline, outsideChanges };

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
