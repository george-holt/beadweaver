'use strict';
/**
 * Named fixtures for the bead page (bw-sjkr): a bead not started, Ready to merge, merged and sent back. Spec:
 * docs/design/bd-ui.md "The bead page's layout"; page: src/views/beadPanelHtml.ts. Each fixture has its own seeded bead of
 * the demo workspace, so one does not leave its state on the next, and writes only inside the temp root.
 */
const { BD, SEEDS } = require('../../seed-bw-demo.js');
const { assertInTempRoot, sh, MIN } = require('./beadRuns.js');

const [NOT_STARTED, READY, MERGED, SENT_BACK] = SEEDS.map((s) => s.id);

const CRITERIA = '1. greet() upper-cases the name when --shout is given.\n2. [review] The usage text reads well.';

function handoff(now) {
  return {
    outcome: 'done',
    summary: 'Added the --shout flag to greet and documented it in the usage text.',
    handoff: 'Found: the name was formatted in one place. Next: the user reviews the usage text.',
    handoff_at: new Date(now - 90 * MIN).toISOString(),
    ac_evidence: JSON.stringify([
      { criterion: 1, met: true, evidence: 'python -m pytest, exit 0', points: ['python -m pytest, exit 0, 12 passed'] },
      { criterion: 2, met: true, evidence: 'greet.py usage text', review: 'Read the usage text printed by greet --help' },
    ]),
    verify: JSON.stringify({ passed: true, at: new Date(now - 80 * MIN).toISOString(), checks: ['handoff', 'acceptance', 'rerun'].map((name) => ({ name, ok: true, detail: '' })) }),
  };
}

function seed(workspace, id, { metadata = {}, labels = [], status }) {
  assertInTempRoot(workspace);
  sh(workspace, BD, [
    'update', id, '--acceptance', CRITERIA, '--description', 'greet should be able to shout the name.', '--design', 'One flag, one branch in greet().',
    ...labels.flatMap((l) => ['--add-label', l]),
    ...Object.entries(metadata).flatMap(([k, v]) => ['--set-metadata', `${k}=${v}`]),
    ...(status ? ['--status', status] : []),
  ]);
}

const fixture = (id, story, make) => ({
  screen: 'bead-page',
  openArgs: [id],
  story,
  apply({ workspace }) {
    seed(workspace, id, make(Date.now(), workspace));
  },
});

const FIXTURES = {
  'bead-page-not-started': fixture(NOT_STARTED, 'A bead nobody has started: the card, What is asked, Relations and Record, with no Result group.', () => ({ labels: ['ui'] })),
  'bead-page-ready': fixture(READY, 'A Ready to merge bead: the Result group above What is asked has one summary line, the agent summary and Open Merge screen.', (now) => ({
    metadata: handoff(now),
    labels: ['dispatch-needs-merge'],
    status: 'in_progress',
  })),
  'bead-page-merged': fixture(MERGED, 'A merged bead: who merged and when, the commit, the approved criterion, rating and note, then five folded rows.', (now, workspace) => ({
    metadata: {
      ...handoff(now),
      merged_commit: sh(workspace, 'git', ['rev-parse', 'HEAD']),
      review_approval: JSON.stringify({ criteria: [2], by: 'Sam', at: new Date(now - 30 * MIN).toISOString() }),
      dx_rating: '4',
      dx_note: 'Small and clear.',
    },
    status: 'closed',
  })),
  'bead-page-sent-back': fixture(SENT_BACK, 'A sent back bead: the reason, who and when, and Show Session.', (now) => ({
    metadata: {
      ...handoff(now),
      review_rejection: JSON.stringify({ criteria: [], reason: 'greet with an empty name prints nothing. Print the usage text instead.', by: 'Sam', at: new Date(now - 20 * MIN).toISOString() }),
    },
    status: 'in_progress',
  })),
};

function applyFixture(workspace, home, name) {
  const found = FIXTURES[name];
  if (!found) throw new Error(`unknown fixture "${name}" (have: ${Object.keys(FIXTURES).join(', ')})`);
  found.apply({ workspace, home });
  return found;
}

module.exports = { FIXTURES, applyFixture };
