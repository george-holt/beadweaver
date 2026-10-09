#!/usr/bin/env node
'use strict';

/*
 * PreToolUse hook (matcher: Bash|PowerShell): denies a merge or close of a dispatched bead unless
 * verify passed. Contract: docs/design/conventions.md#merge-mode. Wired in .claude/settings.json.
 *
 * A bead is dispatched when it has a `dispatch_sling` record (bw-zywh.3) or any `dispatch-*` label
 * other than `dispatch-human` (src/dispatch/conventions.ts). `dispatch-human` alone is what a manual
 * /bead claim carries (bw-zywh.4), so it is not gated; a taken-over bead keeps its sling record and
 * stays gated. Verify passed when metadata `verify` is JSON with `passed: true` (written by verifyBead,
 * src/dispatch/verify.ts). Beads never dispatched (this repo's own /bead sessions) are not gated.
 * Commands gated: `bd close <id>...` and `bd-merge.js <id>`.
 *
 * Deterministic state only. Every ambiguity allows (unreadable bead, no ids, bad stdin): a false
 * denial blocks legitimate work with no way round it, and a false allow is today's behaviour.
 */

const { bd, reviewCriteriaOf } = require('./handoff.js');

const HUMAN = 'dispatch-human';
const BEAD_ID = /^[A-Za-z][A-Za-z0-9_]*-[A-Za-z0-9][A-Za-z0-9._-]*$/;
const FLAGS_WITH_VALUE = new Set(['-C', '-p', '--reason', '--db', '--project']);
const strip = (t) => t.replace(/^["']|["']$/g, '');

/** Bead ids a command closes (`bd close ...`) or merges (`bd-merge.js <id>`); none for prose that merely mentions them. */
function targetIds(command) {
  const ids = [];
  const take = (tokens) => {
    for (let i = 0; i < tokens.length; i++) {
      const t = strip(tokens[i]);
      if (FLAGS_WITH_VALUE.has(t)) i++;
      else if (!t.startsWith('-') && BEAD_ID.test(t)) ids.push(t);
    }
  };
  // Only a segment that *starts* with the command counts, so a commit message quoting it does not.
  for (const seg of (command || '').split(/[;&|\r\n]+/)) {
    const m = /^\s*(?:(?:\S*[\\/])?bd(?:\.exe|\.cmd)?\s+close|node\s+\S*bd-merge\.js)\b(.*)$/i.exec(seg);
    if (m) take(m[1].trim().split(/\s+/).filter(Boolean));
  }
  return [...new Set(ids)];
}

/** Criterion numbers a `review_approval` value (JSON string or object) approves; none when absent or unreadable. */
function approvedCriteria(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return []; }
  }
  return v && Array.isArray(v.criteria) ? v.criteria.filter(Number.isInteger) : [];
}

/** A dispatched bead whose verify passed still needs its [review] criteria approved at Merge (bw-puwb.1). */
function reviewDecision(bead) {
  const approved = new Set(approvedCriteria((bead.metadata || {}).review_approval));
  const missing = reviewCriteriaOf(bead.acceptance_criteria).filter((n) => !approved.has(n));
  if (missing.length === 0) return { allow: true };
  return {
    allow: false,
    reason: `${bead.id} is a dispatched bead with [review] criteria not approved at Merge (criterion ${missing.join(', ')}). ` +
      'Only the human approves them, by pressing Merge... in the Beadweaver cockpit, which records review_approval ' +
      '(docs/design/conventions.md#merge-verbs-bw-rdcs10). Do not merge or close it around that.',
  };
}

/** `{allow: true}` or `{allow: false, reason}` for one bead as `bd show --json` returns it. */
function decide(bead) {
  const labels = bead.labels || [];
  const dispatched = !!(bead.metadata || {}).dispatch_sling || labels.some((l) => l.startsWith('dispatch-') && l !== HUMAN);
  if (!dispatched) return { allow: true };
  let v = (bead.metadata || {}).verify;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { v = undefined; }
  }
  if (v && v.passed === true) return reviewDecision(bead);
  const why = v ? `verify did not pass${v.reason ? `: ${v.reason}` : ''}` : 'there is no verify result';
  return {
    allow: false,
    reason: `${bead.id} is a dispatched bead and ${why}. It cannot be merged or closed until verify passes ` +
      '(docs/design/conventions.md#merge-mode). Run verify; do not work around this gate.',
  };
}

function hookOutput(reason) {
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  });
}

function main() {
  let command;
  try {
    command = JSON.parse(require('node:fs').readFileSync(0, 'utf8')).tool_input.command;
  } catch {
    return 0;
  }
  for (const id of targetIds(command)) {
    let bead;
    try {
      bead = JSON.parse(bd(['show', id, '--json']))[0];
    } catch {
      continue;
    }
    if (!bead) continue;
    const d = decide(bead);
    if (!d.allow) {
      process.stdout.write(hookOutput(d.reason));
      return 0;
    }
  }
  return 0;
}

if (require.main === module) process.exit(main());

module.exports = { targetIds, decide, hookOutput };
