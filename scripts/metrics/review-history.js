#!/usr/bin/env node
'use strict';
/**
 * Review history (bw-dqpn): the phase 5 gate in docs/design/product.md Rollout, "a month of decisions on
 * record; the first criterion whose judgment never varied is visible". Per [review] criterion, how many
 * times a human judged it at Merge, with what outcome, and which are candidates to graduate (phase 6) to a
 * deterministic check or sampled review.
 *
 *   node scripts/metrics/review-history.js <issues.jsonl> [--out <file.md>]
 *
 * The path is required (never the live store; docs/testing.md). The report goes to stdout and to `--out`
 * (default docs/metrics/review-history-2026-10.md in this repo).
 *
 * Source: bead metadata `review_approval` ({criteria:[n], by, at, deferred?}) and `review_rejection`
 * ({criteria:[n], reason, by, at}), JSON strings written by DispatchActions.merge / .reject
 * (src/dispatch/actions.ts; docs/design/conventions.md "Merge approves the [review] criteria").
 *
 * Criterion text: the index `n` is 1-based into the bead's acceptance_criteria split the way the decision
 * screen splits it -- `criteriaOf` in src/dispatch/verify.ts (decisionHtml.ts `criterionRows` calls it);
 * re-implemented below, the same three steps: split on lines, strip a leading list marker, drop blanks. The
 * text is then trimmed and case-folded, so one criterion judged on several beads is one row.
 *
 * Counting: each entry judges every criterion it lists. A rejection is a rejection; an approval is an
 * approval, and a criterion in its `deferred` map, which the human marked Not right, is a rejection (with
 * the deferral as its reason). Its `anyway` list (merged without a mark) is not a judgment. One verdict per criterion text: "never varied (n>=3)" (every judgment the
 * same, at least 3), "varied" (both kinds, whatever n), else "too few". An index past the end of the
 * criteria, or a bead with no acceptance_criteria, is counted as unresolved, never guessed.
 */
const fs = require('node:fs');
const path = require('node:path');

const MIN_JUDGMENTS = 3;

/** Same as src/dispatch/verify.ts criteriaOf: the kit's shared rule (bw-xmqt). */
const { criteriaOf } = require('../../kit/hooks/lib/handoff.js');

const verdictOf = (approvals, rejections) => {
  if (approvals > 0 && rejections > 0) return 'varied';
  return approvals + rejections >= MIN_JUDGMENTS ? `never varied (n>=${MIN_JUDGMENTS})` : 'too few';
};

function parseEntry(raw) {
  if (raw === undefined || raw === null) return undefined;
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return v && Array.isArray(v.criteria) ? v : null;
  } catch {
    return null;
  }
}

/** Per-criterion history over beads (parsed issues.jsonl records). */
function buildHistory(beads) {
  const byText = new Map();
  let unresolved = 0;
  let malformed = 0;
  const judge = (bead, entry, outcome, at, reason) => {
    const texts = criteriaOf(bead.acceptance_criteria);
    for (const n of entry.criteria) {
      const text = texts[n - 1];
      if (text === undefined) {
        unresolved++;
        continue;
      }
      const key = text.toLowerCase();
      const row = byText.get(key) || { text: key, judged: 0, approvals: 0, rejections: 0, first: null, last: null, reasons: [], beads: new Set() };
      row.judged++;
      if (outcome === 'approve') row.approvals++;
      else {
        row.rejections++;
        if (reason) row.reasons.push(reason);
      }
      if (at && (!row.first || at < row.first)) row.first = at;
      if (at && (!row.last || at > row.last)) row.last = at;
      row.beads.add(bead.id);
      byText.set(key, row);
    }
  };
  for (const bead of beads) {
    const meta = bead.metadata || {};
    const approval = parseEntry(meta.review_approval);
    const rejection = parseEntry(meta.review_rejection);
    if (approval === null || rejection === null) malformed++;
    if (rejection) judge(bead, rejection, 'reject', rejection.at, rejection.reason);
    if (approval) {
      const deferred = approval.deferred || {};
      // A deferred criterion is no longer in `criteria` (bw-rabb); an `anyway` one was merged unjudged and counts for neither.
      for (const n of new Set([...approval.criteria, ...Object.keys(deferred).map(Number)])) {
        const isDeferred = Object.prototype.hasOwnProperty.call(deferred, String(n));
        judge(bead, { criteria: [n] }, isDeferred ? 'reject' : 'approve', approval.at, isDeferred ? `deferred to ${deferred[n]}` : undefined);
      }
    }
  }
  const rows = [...byText.values()]
    .map((r) => ({ ...r, beads: [...r.beads].sort(), verdict: verdictOf(r.approvals, r.rejections) }))
    .sort((a, b) => b.judged - a.judged || (a.text < b.text ? -1 : 1));
  return { rows, unresolved, malformed };
}

/** One sentence on the deterministic check that would replace a criterion, from what its text asks a human to look at. */
function checkSentence(text) {
  const t = text.replace(/^\[review\]\s*/, '');
  if (/screenshot|recording|video|gif|demo/.test(t))
    return 'A deterministic check would assert the named media file exists on the branch, is non-empty and decodes (and, for screenshots, differs from the previous baseline by a stated pixel threshold).';
  if (/doc|spec|page|readme|wording|copy|text/.test(t))
    return 'A deterministic check would grep the named doc for the required headings, links and phrases, and run the doc-link checker over it.';
  if (/color|colour|css|layout|align|spacing|px|visible|reads/.test(t))
    return 'A deterministic check would assert the computed style or layout values the criterion names (token use, sizes, overlap) in a rendered DOM test.';
  return 'A deterministic check would turn the judged property into an assertion on the bead\'s output (a test, a grep or a command exit code) and fail the merge when it does not hold.';
}

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const day = (iso) => (iso ? iso.slice(0, 10) : '');

function renderReport({ rows, unresolved, malformed }, { source }) {
  const lines = [];
  lines.push('# Review history: per-[review]-criterion judgments at Merge', '');
  lines.push(`Phase 5 gate, [product.md Rollout](../design/product.md#rollout) row 5: "a month of decisions on record; the first criterion whose judgment never varied is visible". Generated by \`scripts/metrics/review-history.js\` (bw-dqpn) from \`${source}\`.`, '');
  const total = rows.reduce((n, r) => n + r.judged, 0);
  lines.push(`${rows.length} distinct [review] criteria, ${total} judgments. Not counted: ${unresolved} judgments whose criterion index no longer resolves (past the end, or the bead has no acceptance_criteria), ${malformed} unreadable \`review_approval\`/\`review_rejection\` values.`, '');
  lines.push('| Criterion | Times judged | Approvals | Rejections | First | Last | Verdict | Rejection reasons |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const r of rows)
    lines.push(`| ${cell(r.text)} | ${r.judged} | ${r.approvals} | ${r.rejections} | ${day(r.first)} | ${day(r.last)} | ${r.verdict} | ${cell(r.reasons.join('; '))} |`);
  if (rows.length === 0) lines.push('| (none) | | | | | | | |');
  lines.push('', '## Graduation candidates', '');
  lines.push('Phase 6: one [review] criterion becomes a deterministic check or sampled review. Candidates are the criteria whose judgment never varied, most-judged first.', '');
  const candidates = rows.filter((r) => r.verdict.startsWith('never varied'));
  if (candidates.length) {
    candidates.forEach((r, i) => {
      lines.push(`${i + 1}. **${cell(r.text)}** (${r.judged} judgments, all ${r.approvals ? 'approved' : 'rejected'}, ${day(r.first)} to ${day(r.last)}). ${checkSentence(r.text)}`);
    });
  } else {
    const open = rows.filter((r) => r.verdict === 'too few').sort((a, b) => b.judged - a.judged);
    const closest = open[0];
    lines.push(
      closest
        ? `No criterion qualifies yet. The closest, **${cell(closest.text)}**, has ${closest.judged} unvaried judgment${closest.judged === 1 ? '' : 's'} and needs ${MIN_JUDGMENTS - closest.judged} more.`
        : 'No criterion qualifies yet, and none is still unvaried: every judged criterion has varied or has no judgments.',
    );
  }
  lines.push('');
  return lines.join('\n');
}

function main(argv) {
  const args = argv.slice(2);
  const outIdx = args.indexOf('--out');
  const out = outIdx >= 0 ? args.splice(outIdx, 2)[1] : path.join(__dirname, '..', '..', 'docs', 'metrics', 'review-history-2026-10.md');
  const file = args[0];
  if (!file || file.startsWith('--')) {
    console.error('usage: node scripts/metrics/review-history.js <issues.jsonl> [--out <file.md>]');
    return 2;
  }
  const beads = fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
  const report = renderReport(buildHistory(beads), { source: path.basename(file) });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, report);
  process.stdout.write(report);
  return 0;
}

if (require.main === module) process.exit(main(process.argv));

module.exports = { criteriaOf, buildHistory, verdictOf, renderReport, checkSentence, MIN_JUDGMENTS };
