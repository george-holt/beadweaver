#!/usr/bin/env node
'use strict';

/*
 * Invariant tests for the close guard's decision (bw-jztx.7). Enumerates every combination of the
 * facts bd-close-guard.js reads (bead status and type, epic confirmation, and for up to two recorded
 * workspace entries: integration branch present, branch present, tip an ancestor, squash recorded,
 * worktree present, worktree status) through the pure closeVerdict(), and asserts the documented rules
 * as an independent oracle. Complements test-close-guard.js (real git+bd sandbox, a few scenarios);
 * this file is pure, so the whole space runs in milliseconds.
 *
 *   node kit/test/test-close-guard-invariants.js
 *
 * Exits non-zero if any rule is broken, naming the rule, its source, and the facts.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { closeVerdict, isAlreadyClosed, isEntryUnmerged, isEntryDirty, epicNeedsHuman } = require(path.join(HOOKS_DIR, 'lib', 'close-decision'));

const t0 = Date.now();

// ---- the input space ------------------------------------------------------------------------------
const bools = [false, true];
const ENTRY_STATES = [];
for (const integrationBranch of bools)
  for (const branchExists of bools)
    for (const ancestor of bools)
      for (const recordedMerge of bools)
        for (const worktreeExists of bools)
          for (const status of ['', '   \n', ' M file.js\n', '?? new.txt\n', null])
            ENTRY_STATES.push({ integrationBranch, branchExists, ancestor, recordedMerge, worktreeExists, status });

const ENTRY_LISTS = [[], ...ENTRY_STATES.map((e) => [e]), ...ENTRY_STATES.flatMap((a) => ENTRY_STATES.filter((_, i) => i % 7 === 0).map((b) => [a, b]))];
const BEADS = [];
for (const status of ['open', 'in_progress', 'blocked', 'closed'])
  for (const issueType of ['task', 'bug', 'epic'])
    for (const confirmed of bools) BEADS.push({ status, issueType, confirmed });

// ---- the oracle: written from the docs, not from close-decision.js ---------------------------------
// Each rule: [name, source, (facts) => expected verdict or undefined]
const entryMerged = (e) => !e.integrationBranch || !e.branchExists || e.ancestor || e.recordedMerge; // nothing left to merge
const entryClean = (e) => !e.worktreeExists || e.status === null || e.status.trim() === '';

const RULES = [
  ['closing an already-closed bead is denied (silent no-op otherwise)',
    'kit/hooks/bd-close-guard.js:32-40 "Why the already-closed check exists"',
    (f) => (f.status === 'closed' ? { allow: false, rule: 'already-closed' } : undefined)],
  ['a bead is closed only once its branch is merged: an unmerged branch denies',
    'kit/hooks/bd-close-guard.js:9-17 "Why the branch check exists"; CLAUDE.md "A bead may close only after its branch is merged into main"',
    (f) => (f.status !== 'closed' && f.entries.some((e) => !entryMerged(e)) ? { allow: false, rule: 'unmerged-branch' } : undefined)],
  ['a bead is closed only with a clean worktree: uncommitted changes deny',
    'kit/hooks/bd-close-guard.js:18-31 "Why the dirty-worktree check exists"; CLAUDE.md same sentence "...and its worktree is clean"',
    (f) => (f.status !== 'closed' && f.entries.every(entryMerged) && f.entries.some((e) => !entryClean(e)) ? { allow: false, rule: 'dirty-worktree' } : undefined)],
  ['an epic closes only on an explicit user yes',
    'CLAUDE.md "Epics": "An epic closes only on an explicit user yes"; kit/hooks/bd-close-guard.js:270-278',
    (f) => (f.status !== 'closed' && f.entries.every(entryMerged) && f.entries.every(entryClean) && f.issueType === 'epic' && !f.confirmed ? { allow: false, rule: 'epic-close-needs-human' } : undefined)],
  ['everything else is allowed: merged (or nothing to merge), clean, not a unconfirmed epic, not already closed',
    'kit/hooks/bd-close-guard.js:45-50 "Every ambiguity allows rather than denies"',
    (f) => (f.status !== 'closed' && f.entries.every(entryMerged) && f.entries.every(entryClean) && !(f.issueType === 'epic' && !f.confirmed) ? { allow: true } : undefined)],
];

let combos = 0;
const failures = [];
const rulesFired = new Map(RULES.map((r) => [r[0], 0]));
const describe = (f) => JSON.stringify(f);

for (const bead of BEADS) {
  for (const entries of ENTRY_LISTS) {
    combos++;
    const facts = { ...bead, entries };
    const got = closeVerdict(facts);
    for (const [name, source, expected] of RULES) {
      const want = expected(facts);
      if (want === undefined) continue;
      rulesFired.set(name, rulesFired.get(name) + 1);
      // bw-kmdx: only an unmerged branch or a dirty worktree waits for the user's yes; the rest are refused.
      const wantDecision = want.allow ? undefined : want.rule === 'unmerged-branch' || want.rule === 'dirty-worktree' ? 'ask' : 'deny';
      if (got.allow !== want.allow || (!want.allow && (got.rule !== want.rule || got.decision !== wantDecision))) {
        if (failures.length < 20) failures.push(`RULE "${name}" [${source}] broken for ${describe(facts)}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
        else if (failures.length === 20) failures.push('... more failures omitted');
      }
    }
  }
}

// Every rule must have been exercised (a rule that never fires asserts nothing), and the rules must partition the space.
for (const [name, n] of rulesFired) if (n === 0) failures.push(`RULE "${name}" never applied to any combination`);
let covered = 0;
for (const bead of BEADS) for (const entries of ENTRY_LISTS) if (RULES.filter((r) => r[2]({ ...bead, entries }) !== undefined).length === 1) covered++;
if (covered !== combos) failures.push(`the rules do not partition the input space: ${covered} of ${combos} combinations matched exactly one rule`);

// ---- per-predicate boundary checks ---------------------------------------------------------------------
assert.strictEqual(isAlreadyClosed(null), false, 'no bead is not "already closed"');
assert.strictEqual(isAlreadyClosed({ status: 'closed' }), true);
assert.strictEqual(isAlreadyClosed({ status: 'open' }), false);
assert.strictEqual(epicNeedsHuman({ issueType: 'task', confirmed: false }), false, 'only epics need the human yes');
assert.strictEqual(isEntryDirty({ worktreeExists: true, status: '' }), false);
assert.strictEqual(isEntryUnmerged({ integrationBranch: true, branchExists: true, ancestor: false, recordedMerge: false }), true);

// ---- the guard script really uses this decision (a drifting copy would make the invariants vacuous) ----------
const guardSource = fs.readFileSync(path.join(HOOKS_DIR, 'bd-close-guard.js'), 'utf8');
for (const fn of ['isAlreadyClosed', 'isEntryUnmerged', 'isEntryDirty', 'epicNeedsHuman']) {
  if (!new RegExp(`\\b${fn}\\(`).test(guardSource)) failures.push(`bd-close-guard.js no longer calls ${fn}() from lib/close-decision.js: the invariants no longer test what the guard runs`);
}

const ms = Date.now() - t0;
if (failures.length) {
  console.error(`FAIL: ${failures.length} broken invariant(s) over ${combos} combinations\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(`ok: ${combos} close-guard fact combinations satisfy ${RULES.length} named rules (${ms} ms)`);
