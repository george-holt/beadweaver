#!/usr/bin/env node
'use strict';

/*
 * Detect a red main (bw-auda.4): run the build/test commands against a repo's current checkout and
 * file or update one bead per distinct failing test, dedup'd by its full title. An open bead already
 * carrying metadata red_main_test=<title> is updated (red_main_commit moves to the new commit)
 * instead of a second bead being filed for the same failure; a green run files nothing. It closes
 * nothing itself -- a bead it filed is closed the normal way, once the test is fixed.
 *
 * Usage: node scripts/dispatch/check-main-health.js [--repo <path>] [--report <path>] [--commit <sha>]
 *        [--cmd <command>]...
 *
 * --cmd may repeat and runs in order inside --repo (default: the current directory), stopping at the
 * first failure; default is `npm run compile`, `npm test`, then `npm run test:integration-host`. On a failure, --report (default
 * <repo>/test-results/timings.json, the format src/test/suite/reporter.ts writes) is read if it was
 * (re)written after this run started; its `state: 'failed'` entries are the titles filed. If the
 * report is missing or stale -- the failing command never produced one, e.g. a compile error -- the
 * failing command's own text is filed as one synthetic title instead.
 */

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

const { runBd } = require('../../kit/hooks/lib/bd-common');
const { readKitConfig } = require('../../kit/hooks/lib/kit-config');
const { generateId } = require('../../kit/hooks/lib/bead-id');

const META_TEST = 'red_main_test';
const META_COMMIT = 'red_main_commit';
// bw-qhkb.2: `npm test` no longer launches VS Code, so the host half is its own command; merges keep running it until
// bw-qhkb.5 makes the handoff selective.
const DEFAULT_CMDS = ['npm run compile', 'npm test', 'npm run test:integration-host'];

function parseArgs(argv) {
  /** @type {{repo: string, cmds: string[], commit: string | undefined, report: string | undefined}} */
  const out = { repo: process.cwd(), cmds: [], commit: undefined, report: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') out.repo = argv[++i];
    else if (a === '--report') out.report = argv[++i];
    else if (a === '--commit') out.commit = argv[++i];
    else if (a === '--cmd') out.cmds.push(argv[++i]);
    else throw new Error(`check-main-health: unknown argument ${a}`);
  }
  if (out.cmds.length === 0) out.cmds = DEFAULT_CMDS;
  if (!out.report) out.report = path.join(out.repo, 'test-results', 'timings.json');
  return out;
}

function currentCommit(repo) {
  return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

/** Runs `cmds` in order inside `repo`; returns the first failing command, or undefined if all passed. */
function runCommands(repo, cmds) {
  for (const command of cmds) {
    const r = spawnSync(command, { cwd: repo, shell: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.status !== 0) {
      return { command, stdout: r.stdout || '', stderr: r.stderr || '' };
    }
  }
  return undefined;
}

/** Distinct failing test titles from `reportPath`, read only if its mtime is at or after `since` (ms); [] if stale/missing/unreadable. */
function reportFailures(reportPath, since) {
  try {
    if (fs.statSync(reportPath).mtimeMs < since) return [];
    const parsed = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    const tests = Array.isArray(parsed.tests) ? parsed.tests : [];
    const titles = tests.filter((t) => t && t.state === 'failed' && typeof t.title === 'string').map((t) => t.title);
    return [...new Set(titles)];
  } catch {
    return [];
  }
}

/** The one acceptance criterion every Red main bead is born with (bw-ndcu); src/dispatch/intervalChecks.ts's redMainAcceptance writes the same text. */
function redMainAcceptance(title) {
  return `"${title}" passes on main. Checked by: the first scheduled run of its tier after the fix merges shows it with no failure in test-results/runs.jsonl.`;
}

/** The open bead already filed for `title` (metadata red_main_test), or undefined. bd excludes closed issues by default. */
function existingBead(repo, title) {
  const { out } = runBd(['list', '--metadata-field', `${META_TEST}=${title}`, '--json'], { cwd: repo });
  const parsed = JSON.parse(out || '[]');
  return Array.isArray(parsed) && parsed.length > 0 ? parsed[0] : undefined;
}

/** A fresh bw- id, only where this repo's kit config opts into that convention (bd-create-guard.js's own rule); undefined elsewhere. */
function conformantId(repo) {
  if (readKitConfig(repo).idFormat !== 'bw') return undefined;
  const exists = (/** @type {string} */ id) => {
    try {
      runBd(['show', id, '--json'], { cwd: repo });
      return true;
    } catch {
      return false;
    }
  };
  return generateId({ exists });
}

/** File a new bead for `title`/`commit`, or update the existing one. Returns {id, action}. */
function fileOrUpdate(repo, title, commit) {
  const existing = existingBead(repo, title);
  if (existing) {
    const args = ['update', existing.id, '--set-metadata', `${META_COMMIT}=${commit}`];
    if (!String(existing.acceptance_criteria || '').trim()) args.push('--acceptance', redMainAcceptance(title));
    runBd([...args, '--json'], { cwd: repo });
    return { id: existing.id, action: 'updated' };
  }

  const dir = tempWorkspace('bw-red-main-');
  try {
    const file = path.join(dir, 'graph.json');
    const node = {
      key: 'n1',
      title: `Red main: ${title}`,
      type: 'task',
      priority: 2,
      acceptance_criteria: redMainAcceptance(title),
      description: `"${title}" is failing on main at commit ${commit}. Filed by scripts/dispatch/check-main-health.js (bw-auda.4).`,
    };
    fs.writeFileSync(file, JSON.stringify({ nodes: [node] }));
    const { out } = runBd(['create', '--graph', file, '--json'], { cwd: repo });
    const created = JSON.parse(out);
    let id = created.ids && created.ids.n1;
    if (!id) throw new Error(`bd create did not confirm the new issue${created.error ? `: ${created.error}` : ''}`);
    const conformant = conformantId(repo);
    if (conformant) {
      runBd(['rename', id, conformant, '--json'], { cwd: repo });
      id = conformant;
    }
    runBd(['update', id, '--set-metadata', `${META_TEST}=${title}`, '--set-metadata', `${META_COMMIT}=${commit}`, '--json'], { cwd: repo });
    return { id, action: 'created' };
  } finally {
    removeTempWorkspace(dir);
  }
}

function main(argv) {
  const opts = parseArgs(argv);
  const commit = opts.commit || currentCommit(opts.repo);
  const since = Date.now();
  const failure = runCommands(opts.repo, opts.cmds);
  if (!failure) {
    process.stdout.write(`main is green at ${commit}\n`);
    return 0;
  }
  const fromReport = reportFailures(opts.report, since);
  const titles = fromReport.length > 0 ? fromReport : [`command failed: ${failure.command}`];
  for (const title of titles) {
    const r = fileOrUpdate(opts.repo, title, commit);
    process.stdout.write(`${r.action} ${r.id} for "${title}" at ${commit}\n`);
  }
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { redMainAcceptance, parseArgs, currentCommit, runCommands, reportFailures, existingBead, conformantId, fileOrUpdate, main };
