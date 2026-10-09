/**
 * One-off converter (bw-vczt.2): turns the rev-4 design handoff's `data/scenario-v3.json` (its own
 * shorthand shape) into the real `Issue[]` shape (`src/backend/types.ts`), written to
 * `src/test/fixtures/scenario-v3.issues.json`. Run again only if the source scenario changes;
 * the fixture it produces is what tests read.
 *
 * Source fields used: i (id suffix), y (issueType), e (parent epic suffix), t (title), p (priority),
 * status, c/u (createdAt/updatedAt, seconds-less), l (labels), a (1 = has acceptance criteria),
 * b (blocker id suffixes, `blocks` dependencies). `state`, `session`, `why` and the rest are the
 * design prototype's own display fields, not part of `Issue`, so a parallel `expectedState` map is
 * written alongside for tests to use as their oracle.
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', '..', 'docs', 'design', 'source', 'dispatch-views-rev4', 'data', 'scenario-v3.json');
const OUT_ISSUES = path.join(__dirname, '..', '..', 'src', 'test', 'fixtures', 'scenario-v3.issues.json');
const OUT_EXPECTED = path.join(__dirname, '..', '..', 'src', 'test', 'fixtures', 'scenario-v3.expected.json');

const data = JSON.parse(fs.readFileSync(SRC, 'utf8'));

const bwId = (suffix) => `bw-${suffix}`;

/** "2026-09-27T15:00" -> "2026-09-27T15:00:00Z"; passes through anything already Z-terminated or absent. */
function iso(v) {
  if (typeof v !== 'string' || v === '') {
    return undefined;
  }
  return /T\d\d:\d\d$/.test(v) ? `${v}:00Z` : v;
}

const issues = data.beads.map((b) => ({
  id: bwId(b.i),
  title: b.t,
  status: b.status,
  priority: typeof b.p === 'number' ? b.p : 2,
  issueType: b.y,
  ...(b.e ? { parent: bwId(b.e) } : {}),
  ...(iso(b.c) ? { createdAt: iso(b.c) } : {}),
  ...(iso(b.u) ? { updatedAt: iso(b.u) } : {}),
  ...(b.a === 1 ? { acceptanceCriteria: 'Acceptance criteria for the scenario fixture.' } : {}),
  ...(b.l ? { labels: b.l } : {}),
  dependencies: (b.b ?? []).map((dep) => ({ dependsOnId: bwId(dep), type: 'blocks' })),
}));

const expected = {};
for (const b of data.beads) {
  expected[bwId(b.i)] = { state: b.state, stalled: b.stalled === true, stale: b.stale === true };
}

fs.writeFileSync(OUT_ISSUES, `${JSON.stringify(issues, null, 2)}\n`);
fs.writeFileSync(OUT_EXPECTED, `${JSON.stringify(expected, null, 2)}\n`);
console.log(`wrote ${issues.length} issues to ${path.relative(process.cwd(), OUT_ISSUES)}`);
console.log(`wrote ${Object.keys(expected).length} expectations to ${path.relative(process.cwd(), OUT_EXPECTED)}`);
