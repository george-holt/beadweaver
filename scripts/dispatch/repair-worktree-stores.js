#!/usr/bin/env node
'use strict';
/**
 * One-shot repair for bw-nakg: a bead worktree whose `bd` ran its own Dolt server.
 *
 *   node scripts/dispatch/repair-worktree-stores.js [--repo=<main checkout>] [--dry-run]
 *
 * For every `<repo>/.beads/worktrees/<id>`: stops the `dolt sql-server` started from THAT worktree's
 * `.beads/dolt-server-config.yaml` (never the main store's server, matched by exact config path), removes the runtime
 * files that server and `bd` left in the worktree's `.beads/` (all gitignored; the tracked metadata.json, config.yaml,
 * README.md and interactions.jsonl stay), and writes the absolute `.beads/redirect` that pins `bd` there to the main
 * store (src/dispatch/beadWorkspaces.ts pinWorktreeStore does the same for new worktrees). Idempotent: a healthy
 * worktree only gets its redirect. Run from a session that is not itself working a bead in the worktree being repaired.
 *
 * Exit 0 when every worktree was repaired (or already healthy); 1 when a server could not be stopped.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/** Untracked runtime files a per-worktree bd/dolt leaves in `<worktree>/.beads/` (see .beads/.gitignore). */
const RUNTIME = [
  'dolt', 'embeddeddolt', 'dolt-server-config.yaml', 'dolt-server.pid', 'dolt-server.port', 'dolt-server.log',
  'dolt-server.lock', 'dolt-server.activity', 'dolt.gate.lock', '.local_version', 'last-touched', 'dolt-config.log',
  'bd.sock', 'bd.sock.startlock', 'sync-state.json', 'push-state.json', '.exclusive-lock', '.beads-credential-key',
];

const fwd = (p) => path.resolve(p).split(path.sep).join('/');
const same = (a, b) => fwd(a).toLowerCase() === fwd(b).toLowerCase();

/** [{pid, commandLine}] for every running dolt process. */
function listDoltProcesses() {
  if (process.platform === 'win32') {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='dolt.exe'\" | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }"], { encoding: 'utf8' });
    return out.split(/\r?\n/).filter(Boolean).map((l) => ({ pid: Number(l.split('\t')[0]), commandLine: l.split('\t').slice(1).join('\t') }));
  }
  const out = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  return out.split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).flatMap((m) => (m && /\bdolt\b/.test(m[2]) && m[2].includes('sql-server') ? [m] : [])).map((m) => ({ pid: Number(m[1]), commandLine: m[2] }));
}

/** The `--config <path>` a dolt command line names, or undefined. Paths may be quoted and contain spaces. */
function configOf(commandLine) {
  const m = /--config\s+(?:"([^"]+)"|(\S+))/.exec(commandLine);
  return m ? (m[1] ?? m[2]) : undefined;
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function waitGone(pid, alive, ms = 10000) {
  const end = Date.now() + ms;
  while (alive(pid)) {
    if (Date.now() > end) return false;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  return true;
}

/**
 * Remove a path, retrying on the transient Windows locks (EBUSY/EPERM/ENOTEMPTY) a just-killed dolt leaves behind while
 * the OS (or a scanner) releases its handles. Our own loop, on a time budget: rmSync's maxRetries/retryDelay are not
 * honoured by every Node 22 build (the bw-gykx red-main failure: EBUSY on rmdir of `dolt` under a loaded suite run).
 */
function removeWithRetry(f, budgetMs = 60000) {
  const end = Date.now() + budgetMs;
  for (;;) {
    try { fs.rmSync(f, { recursive: true, force: true }); return; } catch (e) {
      if (!['EBUSY', 'EPERM', 'ENOTEMPTY', 'EMFILE', 'ENFILE'].includes(e.code) || Date.now() > end) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
}

function mainCheckout(cwd) {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' }).trim();
  return path.dirname(common);
}

/**
 * @param {{repo: string, dryRun?: boolean, alive?: (pid:number) => boolean, list?: () => {pid:number,commandLine:string}[], kill?: (pid:number) => void, log?: (s:string) => void}} o
 * @returns {{worktree: string, stopped: number[], removed: string[], redirect: boolean, failed: string[]}[]}
 */
function repair({ repo, dryRun = false, list = listDoltProcesses, kill = (pid) => process.kill(pid), alive = isAlive, log = () => {} }) {
  const root = path.join(repo, '.beads', 'worktrees');
  const mainStore = fwd(path.join(repo, '.beads'));
  if (!fs.existsSync(path.join(repo, '.beads', 'metadata.json'))) {
    throw new Error(`${repo} has no .beads/metadata.json; pass --repo=<main checkout>`);
  }
  const dirs = fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(root, e.name)) : [];
  const procs = list();
  return dirs.map((wt) => {
    const beads = path.join(wt, '.beads');
    /** @type {{worktree: string, stopped: number[], removed: string[], redirect: boolean, failed: string[]}} */
    const out = { worktree: wt, stopped: [], removed: [], redirect: false, failed: [] };
    const cfg = path.join(beads, 'dolt-server-config.yaml');
    for (const p of procs) {
      const c = configOf(p.commandLine);
      if (c && same(c, cfg)) {
        log(`${dryRun ? 'would stop' : 'stopping'} dolt pid ${p.pid} (${wt})`);
        if (!dryRun) {
          try {
            kill(p.pid);
            // A killed process holds its data dir open until it is really gone (EBUSY on Windows otherwise).
            if (!waitGone(p.pid, alive)) throw new Error('still running 10 s after being stopped');
            out.stopped.push(p.pid);
          } catch (e) { out.failed.push(`pid ${p.pid}: ${e.message}`); }
        } else {
          out.stopped.push(p.pid);
        }
      }
    }
    if (out.failed.length) return out; // do not delete a data dir under a server that is still running
    for (const name of RUNTIME) {
      const f = path.join(beads, name);
      if (fs.existsSync(f)) {
        log(`${dryRun ? 'would remove' : 'removing'} ${f}`);
        if (!dryRun) {
          try { removeWithRetry(f); } catch (e) { out.failed.push(`${name}: ${e.message}`); continue; }
        }
        out.removed.push(name);
      }
    }
    const want = `${mainStore}\n`;
    const file = path.join(beads, 'redirect');
    const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
    if (have !== want) {
      log(`${dryRun ? 'would write' : 'writing'} ${file}`);
      if (!dryRun) { fs.mkdirSync(beads, { recursive: true }); fs.writeFileSync(file, want); }
      out.redirect = true;
    }
    return out;
  });
}

function main(argv) {
  const arg = (k) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const repo = arg('repo') ?? mainCheckout(process.cwd());
  const results = repair({ repo, dryRun: argv.includes('--dry-run'), log: (s) => console.log(s) });
  let bad = 0;
  for (const r of results) {
    bad += r.failed.length;
    console.log(`${path.basename(r.worktree)}: stopped ${r.stopped.length}, removed ${r.removed.length} runtime file(s), redirect ${r.redirect ? 'written' : 'already set'}${r.failed.length ? `, FAILED ${r.failed.join('; ')}` : ''}`);
  }
  console.log(`${results.length} worktree(s) checked`);
  return bad ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { repair, configOf, listDoltProcesses, RUNTIME };
