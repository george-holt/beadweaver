'use strict';
// Run: node --test scripts/kit/submit-refusals.test.js  (bw-fmsy)
//
// The rules that refuse a Submit before it reads or writes anything (kit/hooks/lib/handoff.js submitRefusals), over plain bead
// records: no bd store, no process. session-events.test.js's "submit writes a manual session ended event" escaped to main 5
// times on 8 Dec 2026 when the handoff was rejected because the bead carried no dispatch-* label; that rule is checked here
// directly, and kit/test/test-submit.js still runs the real script end to end.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { submitRefusals, SESSION_KEY } = require(path.join(__dirname, '..', '..', 'kit', 'hooks', 'lib', 'handoff.js'));

/** A `bd show --json` record owned by session s1. */
const bead = (over = {}) => ({ id: 'bw-aaaa', labels: ['dispatch-running'], metadata: { [SESSION_KEY]: 's1' }, ...over });

test('a bead the session owns and that carries a dispatch-* label may be submitted', () => {
  assert.deepEqual(submitRefusals(bead(), 'bw-aaaa', 's1'), []);
  assert.deepEqual(submitRefusals(bead({ labels: ['pool:x', 'dispatch-waiting'] }), 'bw-aaaa', 's1'), []);
});

test('reproduce: a bead with no dispatch-* label is refused, naming the setting that gives it one (the 8 Dec escape)', () => {
  for (const labels of [[], undefined, ['pool:x', 'hold']]) {
    const out = submitRefusals(bead({ labels }), 'bw-aaaa', 's1');
    assert.equal(out.length, 1, JSON.stringify(labels));
    assert.match(out[0], /^bw-aaaa carries no dispatch-\* label, so nothing would verify its handoff/);
    assert.match(out[0], /dispatchHumanLabel/);
  }
});

test('a session that did not claim the bead is refused, whatever its labels', () => {
  assert.deepEqual(submitRefusals(bead(), 'bw-aaaa', 's2'), ['this session does not own bw-aaaa; only the session that claimed it can submit it']);
  assert.equal(submitRefusals(bead({ metadata: {} }), 'bw-aaaa', 's1').length, 1);
  assert.equal(submitRefusals(bead({ metadata: undefined }), 'bw-aaaa', 's1').length, 1);
});

test('when both rules fail, only ownership is reported: the label is the owner\'s to fix', () => {
  const out = submitRefusals(bead({ labels: [] }), 'bw-aaaa', 's2');
  assert.equal(out.length, 1);
  assert.match(out[0], /does not own/);
});
