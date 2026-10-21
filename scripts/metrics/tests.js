#!/usr/bin/env node
'use strict';
/**
 * Test-run cost report (bw-eawb): per tier, what the shared test-run log (test-results/runs.jsonl,
 * scripts/test-log.js) says runs cost in machine time, how their failures split between real catches
 * and false failures, how often the merge queue bounced a bead, and what each run cost the session that
 * ran it in tokens (from Claude Code transcripts).
 *
 *   npm run metrics -- --tests [repo] [--runs <runs.jsonl>] [--transcripts <file-or-dir>...]
 *
 * Read-only. Prints aggregates only, through the report frame (scripts/metrics/frame.js): each row
 * with its value, sample size, one-line definition and data gaps. See docs/testing.md "The shared run
 * log" for the fields read here.
 *
 * Failure classes, first match wins: expected red (the run carried expectRed) -> recurring (every
 * failing test also failed in another run of the tier on main, by the baseline, or on 3 or more other
 * beads -- not this bead's doing) -> no treeId (a line from before bw-eawb: flaky and catch cannot be
 * told apart without it) -> flaky (another run of the tier on the same treeId passed: same code, other
 * result) -> likely catch (a later run of the tier for the same bead passed on a different treeId: the
 * code changed and the failure went away) -> unresolved (none of these). False failures = recurring +
 * flaky.
 *
 * Tokens: a run is matched to the transcript tool call that ran it (a test command of the run's tier
 * whose call and result bracket the run's `at`, on the same git branch when the transcript records one).
 * Its tokens are the session's assistant messages after that result, up to and including the first that
 * issues a stopping tool call: for a passing run, any tool call (the turn that read the output); for a
 * failing run, the next passing run of that tier or a non-test action (a commit, a bd or handoff command,
 * a push). "Uncached" = input + output + cache-creation tokens; "with cache reads" adds cache reads.
 */
const fs = require('node:fs');
const path = require('node:path');
const frame = require('./frame.js');

const RECURRING_BEADS = 3;
const MATCH_SLACK_MS = 5000;

/** Tier a shell command runs, or null when it is not a test command (node --test alone appends no run line). */
function tierOfCommand(cmd) {
  if (typeof cmd !== 'string') return null;
  if (/\bnpm(?:\.cmd)?\s+run\s+test:integration\b|run-integration\.js|--tier=integration/.test(cmd)) return 'integration';
  if (/\bnpm(?:\.cmd)?\s+run\s+test:scripts\b|run-script-tests\.js/.test(cmd)) return 'script';
  if (/\bnpm(?:\.cmd)?\s+run\s+test:kit\b|kit[\\/]test[\\/]run-all\.js/.test(cmd)) return 'kit';
  if (/\bnpm(?:\.cmd)?\s+run\s+test:all\b|--tier=all/.test(cmd)) return 'all';
  if (/\bnpm(?:\.cmd)?\s+run\s+demo:/.test(cmd)) return 'e2e';
  if (/\bnpm(?:\.cmd)?\s+(?:run\s+)?test(?:\s|$|;|&|\|)|out[\\/]test[\\/]runTest\.js/.test(cmd)) return 'unit';
  return null;
}

/** A command that ends a failure's diagnosis: committing, a bd or handoff step, pushing. */
const NON_TEST_ACTION = /\bgit\s+commit\b|\bgit\s+push\b|(?:^|[\s;&|])bd\s+\w|handoff\.js|bd-submit\.js|bd-session-release\.js|bd-abandon\.js/;

function readJsonlFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* a torn line */
    }
  }
  return out;
}

/** Valid run lines, oldest first; a line missing tier/at/counts is skipped (the log has many writers). */
function loadRuns(file) {
  return readJsonlFile(file)
    .filter((r) => r && typeof r.tier === 'string' && typeof r.at === 'string' && typeof r.failed === 'number' && typeof r.passed === 'number')
    .sort((a, b) => a.at.localeCompare(b.at));
}

const beadsOf = (r) => (Array.isArray(r.beads) && r.beads.length ? r.beads : r.bead ? [r.bead] : []);
const onMain = (r) => r.branch === 'main' || r.branch === 'master' || r.source === 'baseline';
const isFailing = (r) => r.failed > 0;

/** Each run with its failure class (null for a passing run). */
function classify(runs) {
  const byTier = new Map();
  for (const r of runs) byTier.set(r.tier, (byTier.get(r.tier) || []).concat(r));
  const classes = new Map();
  for (const tierRuns of byTier.values()) {
    for (const r of tierRuns) {
      if (!isFailing(r)) {
        classes.set(r, null);
        continue;
      }
      const mine = new Set(beadsOf(r));
      const others = tierRuns.filter((o) => o !== r && isFailing(o));
      const recurs = (test) => {
        const where = others.filter((o) => o.failingTests.includes(test));
        if (where.some((o) => onMain(o) && !(onMain(r) && o.commit === r.commit))) return true;
        if (onMain(r) && where.some((o) => !onMain(o))) return true;
        const beads = new Set(where.flatMap(beadsOf).filter((b) => !mine.has(b)));
        return beads.size >= RECURRING_BEADS;
      };
      let cls;
      if (r.expectRed === true) cls = 'expected red';
      else if (r.failingTests.length > 0 && r.failingTests.every(recurs)) cls = 'recurring';
      else if (typeof r.treeId !== 'string') cls = 'no treeId';
      else if (tierRuns.some((o) => o !== r && !isFailing(o) && o.treeId === r.treeId)) cls = 'flaky';
      else if (tierRuns.some((o) => o.at > r.at && !isFailing(o) && typeof o.treeId === 'string' && o.treeId !== r.treeId && beadsOf(o).some((b) => mine.has(b)))) cls = 'likely catch';
      else cls = 'unresolved';
      classes.set(r, cls);
    }
  }
  return classes;
}

const FALSE_FAILURES = new Set(['recurring', 'flaky']);

// ---------------------------------------------------------------------------
// Transcripts: test calls and the tokens spent after each one's result.
// ---------------------------------------------------------------------------

function contentBlocks(e) {
  const c = e && e.message && e.message.content;
  return Array.isArray(c) ? c : [];
}

/**
 * One session's test calls: [{tier, command, branch, callTs, resultTs, resultIdx}], plus the ordered
 * entries the token windows are cut from.
 */
function readSessionCalls(file) {
  const entries = readJsonlFile(file).filter((e) => !e.isSidechain);
  const calls = [];
  const pending = new Map();
  entries.forEach((e, idx) => {
    const ts = Date.parse(e.timestamp);
    if (e.type === 'assistant') {
      for (const b of contentBlocks(e)) {
        if (b && b.type === 'tool_use' && b.input && typeof b.input.command === 'string') {
          const tier = tierOfCommand(b.input.command);
          if (tier) pending.set(b.id, { tier, command: b.input.command, branch: e.gitBranch, callTs: ts, callIdx: idx });
        }
      }
    } else if (e.type === 'user') {
      for (const b of contentBlocks(e)) {
        if (b && b.type === 'tool_result' && pending.has(b.tool_use_id)) {
          calls.push({ ...pending.get(b.tool_use_id), resultTs: ts, resultIdx: idx });
          pending.delete(b.tool_use_id);
        }
      }
    }
  });
  return { file, entries, calls, unmatchedCalls: pending.size };
}

const usageOf = (u) => ({
  uncached: (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0),
  total: (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0),
});

/**
 * Tokens from `fromIdx` (exclusive) through the first assistant message for which `stops(toolUses)` is
 * true, inclusive. An assistant message split over several entries (same message id) is counted once.
 */
function tokensAfter(entries, fromIdx, stops) {
  const seen = new Set();
  let uncached = 0;
  let total = 0;
  for (let i = fromIdx + 1; i < entries.length; i++) {
    const e = entries[i];
    if (e.type !== 'assistant' || !e.message) continue;
    const id = e.message.id;
    if (e.message.usage && !(id && seen.has(id))) {
      if (id) seen.add(id);
      const u = usageOf(e.message.usage);
      uncached += u.uncached;
      total += u.total;
    }
    const uses = contentBlocks(e).filter((b) => b && b.type === 'tool_use');
    if (uses.length && stops(uses, i)) break;
  }
  return { uncached, total };
}

/** Matches each run to the session call that ran it; returns Map run -> {uncached, total}. */
function attributeTokens(runs, sessions) {
  const out = new Map();
  const callOf = new Map(); // call -> run
  for (const s of sessions) {
    for (const c of s.calls) {
      const run = runs.find((r) => {
        if (r.tier !== c.tier || callOf.has(r) || out.has(r)) return false;
        const at = Date.parse(r.at);
        if (!(at >= c.callTs - MATCH_SLACK_MS && at <= c.resultTs + MATCH_SLACK_MS)) return false;
        return !c.branch || !r.branch || c.branch === r.branch || r.branch === 'HEAD';
      });
      if (run) {
        callOf.set(run, c);
        c.run = run;
      }
    }
  }
  for (const s of sessions) {
    for (const c of s.calls) {
      if (!c.run) continue;
      const run = c.run;
      const failing = isFailing(run);
      // The passing calls of this tier later in the session, by the entry index of the call that issued them.
      const passingCallIdx = new Set(s.calls.filter((o) => o.run && o.tier === run.tier && !isFailing(o.run) && o.callIdx > c.resultIdx).map((o) => o.callIdx));
      out.set(
        run,
        tokensAfter(s.entries, c.resultIdx, (uses, idx) => {
          if (!failing) return true;
          if (passingCallIdx.has(idx)) return true;
          return uses.some((b) => b.input && typeof b.input.command === 'string' && NON_TEST_ACTION.test(b.input.command));
        }),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The report.
// ---------------------------------------------------------------------------

const CLASSES = ['expected red', 'recurring', 'flaky', 'likely catch', 'unresolved', 'no treeId'];
const TIER_ORDER = ['unit', 'integration', 'all', 'script', 'kit', 'e2e'];
const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** `{tiers: [{tier, rows}]}`: frame rows per tier. `runs` from loadRuns, `sessions` from readSessionCalls. */
function testsReport({ runs, sessions = [] }) {
  const classes = classify(runs);
  const tokens = attributeTokens(runs, sessions);
  const unmatchedCalls = sessions.reduce((n, s) => n + s.unmatchedCalls, 0);
  const order = (t) => (TIER_ORDER.includes(t) ? TIER_ORDER.indexOf(t) : TIER_ORDER.length);
  const tiers = [...new Set(runs.map((r) => r.tier))].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  return {
    tiers: tiers.map((tier) => {
      const rs = runs.filter((r) => r.tier === tier);
      const failing = rs.filter(isFailing);
      const count = (cls) => failing.filter((r) => classes.get(r) === cls).length;
      const withCpu = rs.filter((r) => r.cpu && typeof r.cpu.machineBusyS === 'number');
      const queue = rs.filter((r) => r.source === 'queue');
      const bounced = queue.filter(isFailing);
      const matched = rs.filter((r) => tokens.has(r));
      const falseRuns = failing.filter((r) => FALSE_FAILURES.has(classes.get(r)));
      const falseMatched = falseRuns.filter((r) => tokens.has(r));
      const tok = (list, k) => mean(list.map((r) => tokens.get(r)[k]));
      const tokenText = (list) => (list.length ? `${Math.round(tok(list, 'uncached'))} uncached (${Math.round(tok(list, 'total'))} with cache reads)` : null);
      const noCpu = rs.length - withCpu.length;
      const preEawb = rs.filter((r) => !('treeId' in r)).length;
      const row = (key, label, value, n, definition, gaps = []) => ({ key: `tests.${tier}.${key}`, label, window: tier, kind: 'raw', value, n, definition, gaps });
      const tokenGaps = [`${rs.length - matched.length} of ${rs.length} runs not matched to a transcript tool call (run outside Claude Code, in the background, by the merge queue, or the transcript is gone)`];
      if (unmatchedCalls) tokenGaps.push(`${unmatchedCalls} test call(s) across all tiers had no result in their transcript (background runs)`);
      return {
        tier,
        rows: [
          row('runs', 'runs', rs.length, rs.length, 'lines in runs.jsonl for this tier', preEawb ? [`${preEawb} line(s) from before bw-eawb carry no treeId, load or cpu`] : []),
          row(
            'machine_hours',
            'machine hours',
            `${round(rs.reduce((a, r) => a + (r.durationMs || 0), 0) / 3600000, 2)} h wall, ${withCpu.length ? `${round(withCpu.reduce((a, r) => a + r.cpu.machineBusyS, 0) / 3600, 2)} CPU-h` : 'no CPU data'}`,
            rs.length,
            'sum of durationMs (wall clock); CPU-h = sum of cpu.machineBusyS (busy CPU-seconds of the whole machine over each run, all cores -- includes other load, see each run\'s load record)',
            noCpu ? [`${noCpu} of ${rs.length} runs have no machine CPU record (before bw-eawb, or a runner that did not measure its start)`] : [],
          ),
          row(
            'failing',
            'failing runs',
            failing.length ? CLASSES.map((c) => `${c} ${count(c)}`).join(', ') : 'none',
            failing.length,
            'runs with failed > 0, by first matching class: expected red (expectRed) > recurring (every failing test also failed on main/baseline or on 3+ other beads) > no treeId > flaky (same treeId also passed) > likely catch (a later run of the bead passed on a changed tree) > unresolved',
            count('no treeId') ? [`${count('no treeId')} failing run(s) predate treeId, so flaky and catch cannot be told apart for them`] : [],
          ),
          row(
            'queue_bounces',
            'queue bounce-backs',
            queue.length ? `${bounced.length} of ${queue.length} queue runs failed (${[...new Set(bounced.flatMap(beadsOf))].length} bead(s))` : 'no queue runs',
            queue.length,
            'merge-queue runs (source "queue") that failed, and the distinct beads they named',
            ['queue runs carry source and beads only since bw-eawb; earlier queue runs show as ordinary runs on a detached HEAD'],
          ),
          row('tokens_per_run', 'tokens per run', tokenText(matched), matched.length, 'mean tokens the session spent from a run\'s result until it moved on (see the file header: passing run = the next tool call; failing = until its next passing run of the tier or a non-test action)', tokenGaps),
          row('tokens_per_false_failure', 'tokens per false failure', tokenText(falseMatched), falseMatched.length, 'the same, over failing runs classed recurring or flaky', [`${falseRuns.length - falseMatched.length} of ${falseRuns.length} false failures not matched to a transcript`]),
        ],
      };
    }),
  };
}

function renderTests(report) {
  if (!report.tiers.length) return 'no test runs\n';
  return report.tiers.map((t) => `## ${t.tier}\n\n${frame.renderFrame(t.rows)}`).join('\n');
}

/** Every *.jsonl under the given files or directories (one level deep: a projects dir holds one dir per cwd). */
function transcriptFilesIn(targets) {
  const out = [];
  for (const t of targets) {
    let st;
    try {
      st = fs.statSync(t);
    } catch {
      continue;
    }
    if (!st.isDirectory()) {
      out.push(t);
      continue;
    }
    for (const e of fs.readdirSync(t, { withFileTypes: true })) {
      const p = path.join(t, e.name);
      if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
      else if (e.isDirectory()) for (const f of fs.readdirSync(p)) if (f.endsWith('.jsonl')) out.push(path.join(p, f));
    }
  }
  return out;
}

module.exports = { tierOfCommand, loadRuns, classify, readSessionCalls, attributeTokens, testsReport, renderTests, transcriptFilesIn };
