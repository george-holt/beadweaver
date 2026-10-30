#!/usr/bin/env node
'use strict';
/**
 * Retry-prompt delivery (bw-dvgg). For every bead whose metadata records a retry (`dispatch_retry_count`) or a merge
 * fix (`merge_fix_count`), counts the retry prompts (retry.ts: the failed-verify prompt and `mergeFixPrompt`) that
 * reached its session as a user turn, over the transcripts of the bead's worktree
 * (~/.claude/projects/<...-worktrees-<id>>/*.jsonl). A recorded attempt with no matching user turn is a prompt that
 * never submitted: typed into the live TUI, it sat in the input box as a draft (bw-vkbn measured that for long text).
 *
 *   node scripts/metrics/retry-delivery.js [--issues <issues.jsonl>] [--projects <dir>] [--json]
 *
 * Read-only; prints ids and counts, no message text. Limits: the counts are the bead's current ones (a later sling may
 * have reset them), and a draft the human submitted by pressing Enter counts as delivered.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** The openings of every prompt retry.ts sends into a session. */
const PROMPTS = [
  { kind: 'verify', re: /^Verification of this bead failed/ },
  { kind: 'conflict', re: /^(Verification found that this bead does not rebase onto current main|The merge queue could not land this bead)/ },
  { kind: 'tests', re: /^The merge queue rebased this branch onto current main/ },
];

function parseLines(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip a torn line */
    }
  }
  return out;
}

const count = (v) => {
  const n = Number(typeof v === 'string' ? v.trim() : v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Beads with at least one recorded retry or merge fix: [{id, retries, mergeFixes}]. */
function retriedBeads(issues) {
  return issues
    .map((i) => ({ id: i.id, retries: count((i.metadata || {}).dispatch_retry_count), mergeFixes: count((i.metadata || {}).merge_fix_count) }))
    .filter((b) => typeof b.id === 'string' && b.retries + b.mergeFixes > 0);
}

function promptKind(e) {
  if (!e || e.type !== 'user' || e.isSidechain || !e.message) return undefined;
  const c = e.message.content;
  const t = typeof c === 'string' ? c : Array.isArray(c) ? (c.find((b) => b && b.type === 'text') || {}).text : undefined;
  if (typeof t !== 'string') return undefined;
  const s = t.trimStart();
  const p = PROMPTS.find((x) => x.re.test(s));
  return p && p.kind;
}

/** Retry prompts delivered as user turns across `files`, once per entry uuid (a resumed session may repeat history). */
function deliveredIn(files) {
  const seen = new Set();
  const by = { verify: 0, conflict: 0, tests: 0 };
  for (const f of files) {
    for (const e of parseLines(f)) {
      const kind = promptKind(e);
      const key = e.uuid || `${f}:${e.timestamp}`;
      if (kind && !seen.has(key)) {
        seen.add(key);
        by[kind]++;
      }
    }
  }
  return by;
}

/** The transcript files of `id`'s worktree sessions: project dirs named `...-worktrees-<id with non-alphanumerics as ->`. */
function transcriptsOf(projectsDir, id) {
  const suffix = `-worktrees-${id.replace(/[^A-Za-z0-9]/g, '-')}`;
  return fs
    .readdirSync(projectsDir)
    .filter((d) => d.endsWith(suffix))
    .flatMap((d) => {
      const dir = path.join(projectsDir, d);
      return fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f));
    });
}

function measure(issues, projectsDir) {
  const rows = retriedBeads(issues).map((b) => {
    const files = transcriptsOf(projectsDir, b.id);
    const d = deliveredIn(files);
    return { ...b, transcripts: files.length, delivered: d.verify + d.conflict + d.tests, deliveredByKind: d };
  });
  const withTranscripts = rows.filter((r) => r.transcripts > 0);
  const sum = (rs, f) => rs.reduce((n, r) => n + f(r), 0);
  return {
    rows,
    totals: {
      beads: rows.length,
      beadsWithTranscripts: withTranscripts.length,
      recorded: sum(withTranscripts, (r) => r.retries + r.mergeFixes),
      delivered: sum(withTranscripts, (r) => r.delivered),
      beadsShort: withTranscripts.filter((r) => r.delivered < r.retries + r.mergeFixes).length,
    },
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
  };
  const issuesFile = opt('--issues', path.join(process.cwd(), '.beads', 'issues.jsonl'));
  const projectsDir = opt('--projects', path.join(os.homedir(), '.claude', 'projects'));
  const { rows, totals } = measure(parseLines(issuesFile), projectsDir);
  if (args.includes('--json')) {
    console.log(JSON.stringify({ rows, totals }, null, 2));
  } else {
    console.log('bead\tretries\tmergeFixes\ttranscripts\tdelivered');
    for (const r of rows) console.log([r.id, r.retries, r.mergeFixes, r.transcripts, r.delivered].join('\t'));
    console.log(
      `\n${totals.beads} beads with a recorded retry, ${totals.beadsWithTranscripts} with transcripts: ${totals.recorded} retries recorded, ${totals.delivered} retry prompts delivered as user turns; ${totals.beadsShort} beads short.`,
    );
  }
}

module.exports = { PROMPTS, retriedBeads, promptKind, deliveredIn, transcriptsOf, measure };
