'use strict';
// Run: node --test scripts/dispatch/merge-gate.invariants.test.js   (also run by `npm run test:scripts`)
//
// Invariant tests (bw-jztx.7): instead of a handful of hand-picked examples (merge-gate.test.js), enumerate the
// whole small input space of the pure decisions and assert named rules, each citing the doc line it comes from.
// A failure names the rule and the exact input combination that broke it. No process is spawned and nothing
// touches git or the bead store, so the whole file runs in milliseconds.
const test = require('node:test');
const assert = require('node:assert');
const { decide, pushTouchesMain } = require('./merge-gate.js');

// ---------------------------------------------------------------- decide(): dispatched x verify x review x noWork

const DISPATCHED = {
  none: { labels: ['pool:plan-x', 'user-facing'], metadata: {} },
  label: { labels: ['dispatch-running'], metadata: {} },
  sling: { labels: [], metadata: { dispatch_sling: '2026-10-31T06:17:19.480Z/r74' } },
  both: { labels: ['dispatch-needs-merge'], metadata: { dispatch_sling: 'x' } },
};
const isDispatched = (k) => k !== 'none';

const passedObj = { passed: true, label: 'dispatch-needs-merge', checks: [], at: 'x' };
const failedObj = { passed: false, label: 'dispatch-failed', reason: 'tests red', checks: [], at: 'x' };
// verify: [passed?, value placed in metadata.verify (undefined = key absent)]
const VERIFY = {
  absent: [false, undefined],
  passedObject: [true, passedObj],
  passedString: [true, JSON.stringify(passedObj)],
  failedObject: [false, failedObj],
  failedString: [false, JSON.stringify(failedObj)],
  malformedJson: [false, '{"passed": tru'],
  emptyString: [false, ''],
  passedTruthyNotTrue: [false, { passed: 'true' }], // only the boolean true passes
  passedOne: [false, { passed: 1 }],
  nullValue: [false, null],
};

const CRITERIA = 'first [review]-free line\n2. [review] a human judges this\n3. [review] and this too\n4. plain';
const REVIEW = {
  // acceptance_criteria text, review_approval value (undefined = absent), whether all [review] criteria are approved
  noReviewCriteria: ['1. plain\n2. plain', undefined, true],
  approvedAllObject: [CRITERIA, { criteria: [2, 3] }, true],
  approvedAllString: [CRITERIA, JSON.stringify({ criteria: [2, 3] }), true],
  approvedExtra: [CRITERIA, { criteria: [1, 2, 3, 4] }, true],
  approvedPartial: [CRITERIA, { criteria: [2] }, false],
  approvedNone: [CRITERIA, { criteria: [] }, false],
  absent: [CRITERIA, undefined, false],
  malformedJson: [CRITERIA, '{"criteria": [2,', false],
  wrongShape: [CRITERIA, { approved: [2, 3] }, false],
  stringNumbers: [CRITERIA, { criteria: ['2', '3'] }, false], // only integers count
};

function beadOf(d, vKey, rKey) {
  const metadata = { ...DISPATCHED[d].metadata };
  const [, verifyValue] = VERIFY[vKey];
  if (verifyValue !== undefined || vKey === 'nullValue') metadata.verify = verifyValue;
  const [criteria, approval] = REVIEW[rKey];
  if (approval !== undefined) metadata.review_approval = approval;
  return { id: 'bw-abcd', labels: [...DISPATCHED[d].labels], acceptance_criteria: criteria, metadata };
}

// Each rule: [name, citation, predicate(combo) -> expected allow | undefined when the rule says nothing].
const RULES = [
  ['a bead never dispatched is never gated',
    'docs/design/conventions.md:1633-1636 ("a bead never dispatched is not gated"); scripts/dispatch/merge-gate.js:18',
    (c) => (isDispatched(c.d) ? undefined : true)],
  ['a dispatched bead whose verify did not pass is denied, unless it has no branch work',
    'docs/design/conventions.md:1629-1632 (denies unless verify passed) and :1632-1633 (no branch work closes directly)',
    (c) => (isDispatched(c.d) && !c.verifyPassed ? c.noWork : undefined)],
  ['verify passed but a [review] criterion unapproved is denied, even after verify passed',
    'docs/design/conventions.md:1638-1639 ("even after verify passed, so an agent cannot land around the human\'s approval")',
    (c) => (isDispatched(c.d) && c.verifyPassed && !c.reviewsApproved ? false : undefined)],
  ['verify passed and every [review] criterion approved is allowed',
    'docs/design/conventions.md:1629-1631 (unless verify passed) with :1638 (all [review] criteria in review_approval)',
    (c) => (isDispatched(c.d) && c.verifyPassed && c.reviewsApproved ? true : undefined)],
];

test('decide(): every dispatched x verify x review x branchHasNoWork combination obeys every named rule', () => {
  let combos = 0;
  const failures = [];
  for (const d of Object.keys(DISPATCHED)) {
    for (const vKey of Object.keys(VERIFY)) {
      for (const rKey of Object.keys(REVIEW)) {
        for (const noWork of [false, true]) {
          combos++;
          const bead = beadOf(d, vKey, rKey);
          const combo = { d, vKey, rKey, noWork, verifyPassed: VERIFY[vKey][0], reviewsApproved: REVIEW[rKey][2] };
          const got = decide(bead, { branchHasNoWork: noWork });
          for (const [name, cite, expected] of RULES) {
            const want = expected(combo);
            if (want !== undefined && got.allow !== want) {
              failures.push(`RULE "${name}" [${cite}] broken for ${JSON.stringify({ d, vKey, rKey, noWork })}: expected allow=${want}, got allow=${got.allow}`);
            }
          }
          // A denial must carry a stable rule id and a reason naming the bead (the hook output the human reads).
          if (!got.allow) {
            if (!['verify-not-passed', 'review-not-approved'].includes(got.rule)) failures.push(`denial without a known rule id for ${JSON.stringify(combo)}: ${got.rule}`);
            if (!String(got.reason).includes('bw-abcd')) failures.push(`denial reason does not name the bead for ${JSON.stringify(combo)}`);
          }
        }
      }
    }
  }
  assert.strictEqual(combos, 4 * 10 * 10 * 2);
  assert.deepStrictEqual(failures, []);
});

test('decide(): allow is exactly the documented formula over every combination (nothing else allows, nothing else denies)', () => {
  // The four rules above pin each cell; this restates them as one formula, so a cell no rule covers cannot hide.
  for (const d of Object.keys(DISPATCHED)) {
    for (const vKey of Object.keys(VERIFY)) {
      for (const rKey of Object.keys(REVIEW)) {
        for (const noWork of [false, true]) {
          const [verifyPassed] = VERIFY[vKey];
          const reviewsApproved = REVIEW[rKey][2];
          const want = !isDispatched(d) || (verifyPassed ? reviewsApproved : noWork);
          const got = decide(beadOf(d, vKey, rKey), { branchHasNoWork: noWork }).allow;
          assert.strictEqual(got, want, `decide allow for ${JSON.stringify({ d, vKey, rKey, noWork })}`);
        }
      }
    }
  }
});

test('decide(): omitting branchHasNoWork is the same as false (the pure decision denies)', () => {
  const bead = beadOf('label', 'absent', 'noReviewCriteria');
  assert.strictEqual(decide(bead).allow, false);
  assert.strictEqual(decide(bead, {}).allow, false);
  assert.strictEqual(decide(bead, { branchHasNoWork: true }).allow, true);
});

test('decide(): fails open on a bead with no labels, metadata or criteria at all', () => {
  // scripts/dispatch/merge-gate.js:24 "Every ambiguity allows"; an empty record is not a dispatched bead.
  assert.strictEqual(decide({ id: 'bw-abcd' }).allow, true);
  assert.strictEqual(decide({ id: 'bw-abcd', labels: null, metadata: null }).allow, true);
});

// ---------------------------------------------------------------- pushTouchesMain(): every push argument shape

// Args after `git push`. `touches` is the truth: can main/master move?
const PUSHES = [
  // bare forms push the current branch's upstream / matching branches: main may move
  { args: [], touches: true, why: 'bare `git push`' },
  { args: ['origin'], touches: true, why: 'remote only, no refspec' },
  { args: ['-u', 'origin'], touches: true, why: 'flag + remote only' },
  { args: ['--set-upstream', 'origin'], touches: true, why: 'long flag + remote only' },
  { args: ['--force'], touches: true, why: 'bare force' },
  // HEAD: whatever is checked out, which may be main
  { args: ['origin', 'HEAD'], touches: true, why: 'HEAD' },
  { args: ['origin', '+HEAD'], touches: true, why: '+HEAD' },
  // names main / master
  { args: ['origin', 'main'], touches: true, why: 'main' },
  { args: ['origin', 'master'], touches: true, why: 'master' },
  { args: ['origin', 'refs/heads/main'], touches: true, why: 'full ref main' },
  { args: ['origin', 'refs/heads/master'], touches: true, why: 'full ref master' },
  { args: ['origin', '"main"'], touches: true, why: 'quoted main' },
  { args: ['origin', "'master'"], touches: true, why: 'single-quoted master' },
  // refspecs src:dst, +refspec: judged by the destination
  { args: ['origin', 'HEAD:main'], touches: true, why: 'HEAD:main' },
  { args: ['origin', 'bead/bw-x:main'], touches: true, why: 'src:main' },
  { args: ['origin', 'bead/bw-x:refs/heads/main'], touches: true, why: 'src:refs/heads/main' },
  { args: ['origin', '+bead/bw-x:main'], touches: true, why: '+src:main' },
  { args: ['origin', '+main'], touches: true, why: '+main' },
  { args: ['origin', ':main'], touches: true, why: 'delete main (:main)' },
  { args: ['origin', '--delete', 'main'], touches: true, why: '--delete main' },
  { args: ['origin', 'main:bead/bw-x'], touches: false, why: 'main as SOURCE only moves the bead branch' },
  { args: ['origin', 'HEAD:bead/bw-x'], touches: false, why: 'HEAD:bead/... moves only the bead branch' },
  { args: ['origin', 'HEAD:refs/heads/bead/bw-x'], touches: false, why: 'HEAD:refs/heads/bead/...' },
  // --all / --mirror push every ref, main included
  { args: ['--all'], touches: true, why: '--all' },
  { args: ['--all', 'origin'], touches: true, why: '--all origin' },
  { args: ['--mirror', 'origin'], touches: true, why: '--mirror' },
  // other branches only
  { args: ['origin', 'bead/bw-abcd'], touches: false, why: 'bead branch' },
  { args: ['-u', 'origin', 'bead/bw-abcd'], touches: false, why: '-u + bead branch' },
  { args: ['--force-with-lease', 'origin', 'bead/bw-abcd'], touches: false, why: 'lease push of a bead branch' },
  { args: ['origin', '+bead/bw-abcd'], touches: false, why: '+bead branch' },
  { args: ['origin', 'bead/bw-a', 'bead/bw-b'], touches: false, why: 'two bead branches' },
  { args: ['origin', 'bead/bw-a', 'main'], touches: true, why: 'bead branch plus main' },
  { args: ['origin', 'feature/main'], touches: false, why: 'branch merely containing "main"' },
  { args: ['origin', 'mainline'], touches: false, why: 'branch with main as a prefix' },
  { args: ['origin', 'bead/bw-abcd:refs/heads/bead/bw-abcd'], touches: false, why: 'explicit bead refspec' },
  { args: ['origin', 'refs/heads/bead/*:refs/heads/bead/*'], touches: false, why: 'wildcard confined to bead/*' },
  { args: ['origin', 'refs/heads/*:refs/heads/*'], touches: true, why: 'wildcard over every branch' },
  { args: ['origin', 'refs/heads/m*:refs/heads/m*'], touches: true, why: 'wildcard glob matching main' },
];

test('pushTouchesMain(): is true exactly when main/master could move, for every push argument shape', () => {
  // docs/design/conventions.md:1643-1645 ("`git push` that could update `main`"); CLAUDE.md "BW_QUEUE_ONLY":
  // "bare, HEAD, main/master, --all"; scripts/dispatch/merge-gate.js:134 contract.
  const failures = PUSHES.filter((p) => pushTouchesMain(p.args) !== p.touches).map(
    (p) => `RULE "push of main is denied, push of another branch is not" broken for git push ${p.args.join(' ')} (${p.why}): expected ${p.touches}`,
  );
  assert.deepStrictEqual(failures, []);
});

test('pushTouchesMain(): flags may appear anywhere without changing the answer', () => {
  for (const p of PUSHES) {
    for (const flag of ['--no-verify', '--tags', '-q']) {
      assert.strictEqual(pushTouchesMain([flag, ...p.args]), pushTouchesMain(p.args), `${flag} before ${p.args.join(' ')}`);
      assert.strictEqual(pushTouchesMain([...p.args, flag]), pushTouchesMain(p.args), `${flag} after ${p.args.join(' ')}`);
    }
  }
});

// A wildcard refspec pushes every matching branch, main included (bw-jztx.7 finding, fixed bw-ntyh).
test('pushTouchesMain(): a wildcard refspec can move main', () => {
  assert.strictEqual(pushTouchesMain(['origin', 'refs/heads/*:refs/heads/*']), true);
  assert.strictEqual(pushTouchesMain(['origin', '+refs/heads/*:refs/heads/*']), true);
  assert.strictEqual(pushTouchesMain(['origin', '--prune', 'refs/heads/*:refs/heads/*']), true);
});
