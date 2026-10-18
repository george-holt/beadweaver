#!/usr/bin/env node
'use strict';
/**
 * Bug-to-cause attribution (bw-fukq): for every bug in the store, which other bead's change is
 * most likely to have caused it, read off the bug's own title/description/notes.
 *
 *   node scripts/metrics/backfill/attribution.js [--json]
 *
 * Method: find every `bw-*` id the bug's text names that is an existing bead (excluding itself
 * and any bead the text explicitly says is NOT the cause, e.g. "not caused by bw-x"); prefer one
 * with causal language nearby ("regression", "broke", "introduced in/by", "caused by", "root
 * cause", "landed in") over one with none; prefer a single candidate over picking among several.
 * `found_after_landing` is true only when the chosen bead had already closed before this bug was
 * filed -- a genuine post-merge regression, not something caught mid-implementation of the same
 * bead. No candidate at all is a gap (confidence "none"), reported as such rather than guessed.
 * This is read-only and writes nothing to the live store; `check-attribution.js --apply` does
 * that, and only after a human has reviewed a sample (docs/metrics/backfill/review.md).
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ID_RE = /\bbw-[a-z0-9]{3,6}(?:\.\d+)*\b/g;
// Deliberately specific: a bare "from"/"after"/"since" is too generic ("evidence from bw-x",
// "found after bw-x landed" as a timestamp, not a cause) and produced false "high confidence"
// attributions in review -- see docs/metrics/backfill/review.md's Why.
const CAUSAL_RE = /(regress\w*|\bbroke\b|broken by|introduc\w*\s+(?:in|by)|caused by|caus\w* (?:by|it)|landed in|root cause|following a regression)/gi;
// "Not caused by bw-x" matches CAUSAL_RE too (it contains "caused by"); a negation within a few
// words before the causal phrase flips it from evidence into an explicit denial, which review
// caught (docs/metrics/backfill/review.md) for bugs that said exactly this about another bead.
const NEGATION_RE = /\b(not|never|n't|isn't|wasn't|doesn't|didn't|no)\b/i;

function textOf(bug) {
  return `${bug.title}\n${bug.description || ''}\n${bug.notes || ''}`;
}

/** Every existing-bead id the bug's own text names (never itself, never one explicitly denied as the cause), each flagged if causal language sits near its mention. */
function candidateMentions(bug, byId) {
  const text = textOf(bug);
  const byMentionId = new Map();
  let m;
  ID_RE.lastIndex = 0;
  while ((m = ID_RE.exec(text))) {
    if (m[0] === bug.id) continue;
    const bead = byId.get(m[0]);
    if (!bead) continue;
    const windowStart = Math.max(0, m.index - 40);
    const windowEnd = Math.min(text.length, m.index + m[0].length + 20);
    const window = text.slice(windowStart, windowEnd);
    let causal = false;
    let denied = false;
    CAUSAL_RE.lastIndex = 0;
    for (let c; (c = CAUSAL_RE.exec(window)); ) {
      const before = window.slice(Math.max(0, c.index - 15), c.index);
      if (NEGATION_RE.test(before)) denied = true;
      else causal = true;
    }
    const existing = byMentionId.get(m[0]);
    if (!existing) byMentionId.set(m[0], { id: m[0], index: m.index, causal, denied, bead });
    else {
      if (causal) existing.causal = true;
      if (denied) existing.denied = true;
    }
  }
  return [...byMentionId.values()].filter((mm) => !mm.denied);
}

const landedBefore = (bug, mention) => !!(mention.bead.closed_at && mention.bead.closed_at <= bug.created_at);
const earliest = (mentions) => mentions.slice().sort((a, b) => a.index - b.index)[0];

/** {caused_by, confidence: "high"|"medium"|"low"|"none", found_after_landing: bool|null, reason} for one bug. */
function classify(bug, byId) {
  const mentions = candidateMentions(bug, byId);
  if (mentions.length === 0) {
    return { caused_by: null, confidence: 'none', found_after_landing: null, reason: 'no bead referenced in the bug text' };
  }
  const causal = mentions.filter((m) => m.causal);
  let chosen;
  let confidence;
  let reason;
  if (causal.length === 1) {
    chosen = causal[0];
    confidence = 'high';
    reason = 'single candidate, causal language nearby';
  } else if (causal.length > 1) {
    chosen = earliest(causal);
    confidence = 'medium';
    reason = `multiple candidates with causal language [${causal.map((m) => m.id).join(', ')}]; chose the first mentioned`;
  } else if (mentions.length === 1) {
    chosen = mentions[0];
    confidence = 'medium';
    reason = 'single candidate, no causal language';
  } else {
    const landed = mentions.filter((m) => landedBefore(bug, m));
    if (landed.length) {
      chosen = earliest(landed);
      reason = `multiple candidates [${mentions.map((m) => m.id).join(', ')}], no causal language; chose the first that had already landed`;
    } else {
      chosen = earliest(mentions);
      reason = `multiple candidates [${mentions.map((m) => m.id).join(', ')}], none landed before this bug and none with causal language; chose the first mentioned`;
    }
    confidence = 'low';
  }
  return { caused_by: chosen.id, confidence, found_after_landing: landedBefore(bug, chosen), reason };
}

/** One row per bug, in `bugs` order: {bug, caused_by, found_after_landing, confidence, reason}. */
function buildRows(bugs, beads) {
  const byId = new Map(beads.map((b) => [b.id, b]));
  return bugs.map((bug) => ({ bug: bug.id, ...classify(bug, byId) }));
}

const MAX_BUFFER = 64 * 1024 * 1024;

function bdJson(args) {
  // bd is a .cmd shim on Windows; args are fixed words only, never interpolated user input.
  const r = spawnSync('bd', args, { encoding: 'utf8', maxBuffer: MAX_BUFFER, shell: process.platform === 'win32' });
  if (r.status !== 0) {
    throw new Error(`bd ${args.join(' ')} failed (exit ${r.status}):\n${r.stderr || r.stdout}`);
  }
  return JSON.parse(r.stdout);
}

function fetchBugs() {
  return bdJson(['list', '--type', 'bug', '--all', '-n', '0', '--json']);
}

function fetchAllBeadsBrief() {
  return bdJson(['list', '--all', '-n', '0', '--json', '--brief']);
}

if (require.main === module) {
  const json = process.argv.includes('--json');
  const bugs = fetchBugs();
  const beads = fetchAllBeadsBrief();
  const rows = buildRows(bugs, beads);
  if (json) {
    console.log(JSON.stringify(rows, null, 2));
  } else {
    const outDir = path.join(__dirname, '..', '..', '..', 'docs', 'metrics', 'backfill');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, 'bug-attribution.jsonl');
    fs.writeFileSync(outFile, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
    const byConfidence = {};
    for (const r of rows) byConfidence[r.confidence] = (byConfidence[r.confidence] || 0) + 1;
    console.log(`wrote ${rows.length} rows to ${outFile}`);
    console.log(`confidence: ${JSON.stringify(byConfidence)}`);
  }
}

module.exports = { candidateMentions, classify, buildRows, textOf, ID_RE, CAUSAL_RE };
