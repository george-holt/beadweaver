#!/usr/bin/env node
'use strict';
/**
 * How many of an agent's validation commands are piped through a filter (bw-mzwa AC6, docs/design/checks.md
 * "Session capture"). The session study (2026-12-08, before capture existed) measured 56% (1,738 of 3,102 over
 * 283 sessions, 2026-11-08 to 2026-12-08): a pipe replaces the runner's exit code with the filter's and shows
 * only the filtered text, so recording the shell tool's output would keep the wrong result. This reports the same
 * share for sessions after capture landed, beside that baseline, so whether the wrapper's summary lets agents
 * stop filtering can be read.
 *
 *   node scripts/metrics/session-runs.js --since <YYYY-MM-DD> [--projects <dir>] [--json]
 *
 * Read-only. Reads the Claude transcripts of bead sessions (`<projects>/*--beads-worktrees-bw-*`/*.jsonl, default
 * ~/.claude/projects) and counts, per Bash/PowerShell tool call at or after --since, each stage that is a
 * validation command (the kit's recognition: configured runners, recognised test runners, and this repo's
 * `node kit/test/test-*.js` and `node scripts/check-*.js`; demo commands excluded), and how many of those are
 * followed by a pipe. The transcript holds the command the agent typed, not the rewritten one, so the share is the
 * agent's own choice. Sidechain (subagent) entries are ignored. Output carries counts only, no command text.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { recognise } = require('../../kit/hooks/lib/session-run');
const { splitCommandText } = require('../../kit/hooks/lib/shell');

/** The study before capture (plan.md "The session study"): validation commands piped through a filter. */
const BASELINE = { share: 0.56, piped: 1738, total: 3102, from: '2026-11-08', to: '2026-12-08' };
const PATTERNS = ['node kit/test/test-*.js', 'node scripts/check-*.js'];

/** Validation stages in one shell command: [{ piped }]. A stage is piped when the next stage is joined to it by `|`. */
function validationStages(command) {
  const pieces = splitCommandText(String(command), { orOr: true });
  const out = [];
  for (const p of pieces) {
    const text = p.text.replace(/\s\d?>&\d\b/g, '').replace(/^(?:\w+=\S+\s+)+/, '');
    if (recognise(text, { patterns: PATTERNS })) out.push({ piped: p.sep === '|' });
  }
  return out;
}

function* transcripts(root) {
  if (!fs.existsSync(root)) return;
  const stat = fs.statSync(root);
  if (stat.isFile()) return yield root;
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const p = path.join(root, e.name);
    if (e.isDirectory()) yield* transcripts(p);
    else if (e.name.endsWith('.jsonl')) yield p;
  }
}

/** Counts for every tool call in `files` at or after `since` (a Date). */
function count(files, since) {
  const r = { sessions: 0, calls: 0, validation: 0, piped: 0 };
  for (const file of files) {
    let seen = false;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (e.isSidechain || e.type !== 'assistant' || !(new Date(e.timestamp) >= since)) continue;
      for (const b of Array.isArray(e.message && e.message.content) ? e.message.content : []) {
        if (!b || b.type !== 'tool_use' || !['Bash', 'PowerShell'].includes(b.name) || typeof (b.input || {}).command !== 'string') continue;
        r.calls += 1;
        const stages = validationStages(b.input.command);
        if (stages.length) seen = true;
        r.validation += stages.length;
        r.piped += stages.filter((s) => s.piped).length;
      }
    }
    if (seen) r.sessions += 1;
  }
  return r;
}

const pct = (n, d) => (d === 0 ? 'n/a' : `${Math.round((100 * n) / d)}%`);

function report(since, projectsDir) {
  const dirs = fs.existsSync(projectsDir)
    ? fs.statSync(projectsDir).isFile()
      ? [projectsDir]
      : fs.readdirSync(projectsDir).filter((d) => /--beads-worktrees-bw-/.test(d) || fs.statSync(path.join(projectsDir, d)).isFile()).map((d) => path.join(projectsDir, d))
    : [];
  const files = dirs.flatMap((d) => [...transcripts(d)]);
  const after = count(files, since);
  return { since: since.toISOString().slice(0, 10), after, baseline: BASELINE };
}

function format(r) {
  const a = r.after;
  return [
    `Validation commands piped through a filter, sessions since ${r.since}: ${pct(a.piped, a.validation)} (${a.piped} of ${a.validation}, ${a.sessions} sessions with a validation command)`,
    `Before capture (${r.baseline.from} to ${r.baseline.to}):        ${pct(r.baseline.piped, r.baseline.total)} (${r.baseline.piped.toLocaleString('en-US')} of ${r.baseline.total.toLocaleString('en-US')})`,
  ].join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const sinceText = opt('--since');
  const since = sinceText ? new Date(sinceText) : null;
  if (!since || Number.isNaN(since.getTime())) {
    console.error('usage: node scripts/metrics/session-runs.js --since <YYYY-MM-DD> [--projects <dir>] [--json]');
    process.exit(2);
  }
  const r = report(since, opt('--projects') || path.join(os.homedir(), '.claude', 'projects'));
  console.log(args.includes('--json') ? JSON.stringify(r, null, 2) : format(r));
}

module.exports = { validationStages, count, report, format, BASELINE };
