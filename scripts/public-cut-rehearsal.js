'use strict';

/*
 * The rehearsal of the cut (bw-vbsy.13): the whole sequence of the real cut, run against a private SCRATCH repository,
 * because the cut is a one-way door once the repo is public. Runbook: docs/runbooks/public-cut.md.
 *
 *   node scripts/public-cut-rehearsal.js --source <repo path or url> --private <private.json> --scratch <empty repo url or path>
 *        --report <dir> --work <new, empty, SHORT dir> [--store <dir holding .beads>] [--decisions <file>] [--verify "<cmd>" ...]
 *
 * In order, each step a function of the one before:
 *   0 runbook   docs/runbooks/public-cut.md has a numbered step for removing the store's sync to the code remote, for
 *               pointing the store backup at the private archive repo, and for the no-refs/dolt/data after-check (bw-txvm)
 *   1 rewrite   fresh clone of --source, filtered (public-history.js)                  -> <work>/public
 *   2 scan      every commit scanned (history-scan.js); a finding with no decision fails
 *   3 push      main to --scratch, which must hold no branch yet; never forced
 *   4 clone     clone --scratch back (--no-local), same head as the rewritten history, same commit count; measured
 *   5 after     --scratch holds no refs/dolt/* and no __dolt_remote_info__ branch: the bead store was not published (bw-txvm)
 *   6 remap     copy of --store's .beads, merged_commit remapped there (rewrite-merged-commits.js --apply); a bead the
 *               table cannot map fails the step. The live store is never opened for writing.
 *   7 verify    each --verify command (default: npm ci, npm run compile, npm test) run in the clone
 * It writes report.json and report.md to --report and exits 0 only when every step passed, zero findings are
 * undecided and no bead is left unmapped. The report holds counts, sizes and ids, never a private string.
 *
 * Refuses a --scratch that is the source (its own url or path) or that already has a branch: the rehearsal is not a
 * second way to publish, and there is no force in it.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildPublicHistory } = require('./public-history');
const { scanHistory, undecidedFindings, describe } = require('./history-scan');
const { parseCommitMap, rewriteMergedCommits } = require('./rewrite-merged-commits');
const { runBd } = require('../kit/hooks/lib/bd-common');

const DEFAULT_VERIFY = ['npm ci', 'npm run compile', 'npm test'];
const RUNBOOK = path.join(__dirname, '..', 'docs', 'runbooks', 'public-cut.md');
const STEP_COUNT = 8;

function run(cwd, cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, ...opts });
  if (r.error) throw new Error(`${cmd} ${args.join(' ')}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ').slice(0, 200)} failed (exit ${r.status}) in ${cwd}\n${(r.stderr || '').slice(-2000)}`);
  return r.stdout;
}
const git = (cwd, ...args) => run(cwd, 'git', args);

const norm = (s) => path.resolve(s).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const isUrl = (s) => /^[a-z][a-z0-9+.-]*:\/\/|^git@/i.test(s);
const sameLocation = (a, b) => (isUrl(a) || isUrl(b) ? a.replace(/\.git$/, '').toLowerCase() === b.replace(/\.git$/, '').toLowerCase() : norm(a) === norm(b));

/** The size facts of a clone: pack KiB and the bytes of the tracked files. */
function measure(dir) {
  const m = /^size-pack: (\d+)/m.exec(git(dir, 'count-objects', '-v'));
  let bytes = 0;
  for (const f of git(dir, 'ls-files', '-z').split('\0').filter(Boolean)) {
    try {
      bytes += fs.statSync(path.join(dir, f)).size;
    } catch {
      /* a path git lists and the checkout lacks: not counted */
    }
  }
  return { packKib: m ? Number(m[1]) : 0, trackedBytes: bytes };
}

/**
 * A copied store must not find the live one. Its server files (pid, port, config, locks) name the live server: with
 * them, `bd -C <copy>` talks to the live store and a "rehearsal" writes to it (it did, 2026-12-06, 1,103 beads).
 * So they are deleted from the copy, and `assertNotLive` checks before any write.
 */
function isolateStoreCopy(copyBeads) {
  for (const name of fs.readdirSync(copyBeads)) {
    if (/^dolt-server/.test(name) || /\.lock$/.test(name) || name === 'redirect') fs.rmSync(path.join(copyBeads, name), { recursive: true, force: true });
  }
}

const portOf = (beadsDir) => {
  try {
    return fs.readFileSync(path.join(beadsDir, 'dolt-server.port'), 'utf8').trim();
  } catch {
    return undefined;
  }
};

/** Throws unless `bd` on the copy resolves to the copy's own database and (when it runs a server) its own port. */
function assertNotLive(copy, liveBeads) {
  const where = runBd(['where', '-C', copy], { cwd: copy }).out;
  if (!where.replace(/\\/g, '/').toLowerCase().includes(norm(copy))) throw new Error(`bd resolves the store copy to somewhere else than ${copy}:\n${where}`);
  runBd(['list', '--limit', '1', '--json', '-C', copy], { cwd: copy }); // starts the copy's own server, if its mode has one
  assertOwnPort(path.join(copy, '.beads'), liveBeads);
}

/** Throws when the copy's server files name the live store's port. */
function assertOwnPort(copyBeads, liveBeads) {
  const mine = portOf(copyBeads);
  const live = portOf(liveBeads);
  if (mine !== undefined && mine === live) throw new Error(`the store copy uses the live store's server (port ${live}); nothing was written`);
}

function stopServer(copy, liveBeads) {
  const mine = portOf(path.join(copy, '.beads'));
  if (mine === undefined || mine === portOf(liveBeads)) return; // no server of its own: nothing to stop
  try {
    runBd(['dolt', 'stop', '-C', copy], { cwd: copy });
  } catch {
    /* embedded mode has no server */
  }
}

/**
 * The refs of `url` that a pushed bead store leaves: `bd dolt push` writes `refs/dolt/data` (and, with a git remote,
 * `refs/heads/__dolt_remote_info__`). A public repo holding either has published the bead store, which cannot be taken back.
 */
function storeRefsOn(url) {
  return git(process.cwd(), 'ls-remote', url)
    .split('\n')
    .map((l) => l.trim().split(/\s+/)[1])
    .filter((ref) => ref && (/^refs\/dolt\//.test(ref) || /__dolt_remote_info__/.test(ref)));
}

/** The after-check of the cut (bw-txvm): throws when the repo at `url` holds any bead-store ref. */
function assertNoStoreRefs(url) {
  const refs = storeRefsOn(url);
  if (refs.length) throw new Error(`${url} holds the bead store (${refs.join(', ')}); the repo must not be made public`);
  return { storeRefs: 0 };
}

/**
 * The runbook is part of the rehearsal (bw-txvm): each thing the cut must do to the bead store has to be a numbered
 * step of the table, and a missing one fails the rehearsal rather than waiting for the real cut to find out.
 * Returns the step number each requirement was found in.
 */
const RUNBOOK_REQUIREMENTS = [
  ['store-sync-removed', /remove the store's Dolt remote.*sync\.remote/i],
  ['store-backup-at-archive', /off-machine backup.*private archive repo/i],
  ['no-store-refs-on-public', /holds no `?refs\/dolt\/data/],
];
function checkRunbook(text) {
  const rows = text.split('\n').filter((l) => /^\| \d+ \|/.test(l));
  const found = {};
  const missing = [];
  for (const [need, re] of RUNBOOK_REQUIREMENTS) {
    const row = rows.find((r) => re.test(r));
    if (row) found[need] = Number(/^\| (\d+) \|/.exec(row)[1]);
    else missing.push(need);
  }
  if (missing.length) throw new Error(`docs/runbooks/public-cut.md has no step for: ${missing.join(', ')}`);
  return found;
}

/** The steps, each `(ctx) => facts`; a throw fails the step and stops the run. */
function steps(opt, ctx) {
  const priv = JSON.parse(fs.readFileSync(opt.private, 'utf8'));
  const decisions = opt.decisions ? JSON.parse(fs.readFileSync(opt.decisions, 'utf8')).decisions || [] : [];
  return [
    ['runbook', () => ({ runbookSteps: checkRunbook(fs.readFileSync(opt.runbook || RUNBOOK, 'utf8')) })],
    ['rewrite', () => {
      const r = buildPublicHistory({ source: opt.source, out: path.join(ctx.work, 'public'), priv, report: path.join(ctx.work, 'history-report') });
      ctx.public = r.outDir;
      ctx.mapFile = path.join(r.reportDir, 'commit-map.txt');
      return { commitsBefore: r.before.commits, commitsAfter: r.after.commits, packKibAfter: r.after.packKib, pathsRemoved: r.removed.length };
    }],
    ['scan', () => {
      const result = scanHistory({ repo: ctx.public, priv });
      const undecided = undecidedFindings(result.findings, decisions);
      ctx.undecided = undecided.length;
      if (undecided.length) throw new Error(`${undecided.length} of ${result.findings.length} findings have no valid decision:\n` + undecided.map((u) => `  ${describe(u.finding)}  [${u.problem}]`).join('\n'));
      return { commitsScanned: result.commits, findings: result.findings.length, undecided: 0, images: result.images.length };
    }],
    ['push', () => {
      const heads = git(ctx.public, 'ls-remote', '--heads', opt.scratch).trim();
      if (heads) throw new Error(`--scratch already has branches (${heads.split('\n').length}); the rehearsal needs an empty repository and never forces`);
      git(ctx.public, 'push', opt.scratch, 'main:refs/heads/main');
      return { pushed: 'main' };
    }],
    ['clone', () => {
      const dir = path.join(ctx.work, 'clone');
      git(ctx.work, 'clone', '--no-local', '--no-tags', '--branch', 'main', opt.scratch, dir);
      const head = git(dir, 'rev-parse', 'HEAD').trim();
      const want = git(ctx.public, 'rev-parse', 'main').trim();
      if (head !== want) throw new Error(`the clone's head ${head} is not the pushed head ${want}`);
      const commits = Number(git(dir, 'rev-list', '--count', 'HEAD').trim());
      const expected = Number(git(ctx.public, 'rev-list', '--count', 'main').trim());
      if (commits !== expected) throw new Error(`the clone has ${commits} commits, the pushed history ${expected}`);
      ctx.clone = dir;
      const size = measure(dir);
      ctx.size = size;
      return { head, commits, ...size };
    }],
    ['after-checks', () => assertNoStoreRefs(opt.scratch)],
    ['remap', () => {
      if (!opt.store) return { skipped: 'no --store given: merged_commit not rehearsed' };
      const src = path.join(path.resolve(opt.store), '.beads');
      if (!fs.existsSync(src)) throw new Error(`--store ${opt.store} has no .beads`);
      const copy = path.join(ctx.work, 'store-copy');
      fs.mkdirSync(copy, { recursive: true });
      fs.cpSync(src, path.join(copy, '.beads'), { recursive: true });
      isolateStoreCopy(path.join(copy, '.beads'));
      git(copy, 'init', '-q');
      const map = parseCommitMap(fs.readFileSync(ctx.mapFile, 'utf8'));
      assertNotLive(copy, src);
      let r;
      try {
        r = rewriteMergedCommits({ repo: copy, map, apply: true });
      } finally {
        stopServer(copy, src); // only the copy's own server: never one shared with the live store
      }
      ctx.remapped = r.rewritten;
      ctx.listedBeads = r.listed.length;
      if (r.listed.length) throw new Error(`${r.listed.length} bead(s) not mapped:\n` + r.listed.map((l) => `  ${l.id} ${l.commit} ${l.why}`).join('\n'));
      return { beadsWithMergedCommit: r.total, remapped: r.rewritten, alreadyRemapped: r.alreadyDone, listed: 0 };
    }],
    ['verify', () => {
      const out = [];
      for (const cmd of opt.verify.length ? opt.verify : DEFAULT_VERIFY) {
        const r = spawnSync(cmd, { cwd: ctx.clone, shell: true, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
        out.push({ command: cmd, exit: r.status });
        if (r.status !== 0) throw new Error(`\`${cmd}\` exited ${r.status} in the clone\n${((r.stdout || '') + (r.stderr || '')).slice(-2000)}`);
      }
      return { commands: out };
    }],
  ];
}

function rehearse(opt) {
  for (const k of ['source', 'private', 'scratch', 'report', 'work']) if (!opt[k]) throw new Error(`--${k} is required`);
  if (sameLocation(opt.source, opt.scratch)) throw new Error('--scratch is the same repository as --source');
  const work = path.resolve(opt.work);
  if (fs.existsSync(work) && fs.readdirSync(work).length) throw new Error(`--work ${work} is not empty`);
  fs.mkdirSync(work, { recursive: true });
  const reportDir = path.resolve(opt.report);
  fs.mkdirSync(reportDir, { recursive: true });
  const ctx = { work };
  const report = { startedAt: new Date().toISOString(), steps: [], passed: false };
  for (const [name, fn] of steps({ verify: [], ...opt }, ctx)) {
    const t = Date.now();
    try {
      const facts = fn();
      report.steps.push({ step: name, ok: true, ms: Date.now() - t, ...facts });
    } catch (e) {
      report.steps.push({ step: name, ok: false, ms: Date.now() - t, error: e instanceof Error ? e.message : String(e) });
      break;
    }
  }
  const clean = report.steps.length === STEP_COUNT && report.steps.every((s) => s.ok);
  report.cloneSize = ctx.size;
  report.undecidedFindings = ctx.undecided ?? null;
  report.remappedBeads = ctx.remapped ?? null;
  report.passed = clean;
  report.work = work;
  fs.writeFileSync(path.join(reportDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(path.join(reportDir, 'report.md'), markdown(report));
  return report;
}

function markdown(r) {
  const size = r.cloneSize ? `${r.cloneSize.packKib} KiB packed, ${r.cloneSize.trackedBytes} bytes of tracked files` : 'not measured (the run stopped before the clone)';
  return [
    `# Rehearsal of the cut: ${r.passed ? 'PASSED' : 'FAILED'}`,
    '',
    `- Clone size: ${size}`,
    `- Undecided findings: ${r.undecidedFindings === null ? 'not scanned' : r.undecidedFindings}`,
    `- Remapped beads: ${r.remappedBeads === null ? 'not run' : r.remappedBeads}`,
    '',
    '| step | result | ms | detail |',
    '| --- | --- | --- | --- |',
    ...r.steps.map((s) => {
      const { step, ok, ms, error, ...facts } = s;
      return `| ${step} | ${ok ? 'ok' : 'FAILED'} | ${ms} | ${(error ? error.split('\n')[0] : JSON.stringify(facts)).replace(/\|/g, '\\|')} |`;
    }),
    '',
  ].join('\n');
}

function parseArgs(argv) {
  const opt = { verify: [] };
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error('usage: public-cut-rehearsal.js --source <repo> --private <file> --scratch <empty repo> --report <dir> --work <dir> [--store <dir>] [--decisions <file>] [--verify <cmd>]...');
    const k = argv[i].slice(2);
    if (k === 'verify') opt.verify.push(argv[i + 1]);
    else opt[k] = argv[i + 1];
  }
  return opt;
}

function main(argv) {
  const r = rehearse(parseArgs(argv));
  process.stdout.write(markdown(r));
  process.stdout.write(`report: ${path.resolve(parseArgs(argv).report)}\n`);
  process.exit(r.passed ? 0 : 1);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
}

module.exports = { rehearse, markdown, measure, sameLocation, isolateStoreCopy, assertOwnPort, stopServer, checkRunbook, assertNoStoreRefs, storeRefsOn, RUNBOOK, DEFAULT_VERIFY };
