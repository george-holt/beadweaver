'use strict';
// Run: node --test scripts/metrics/transcripts.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readSession, readFiles, byBead, isHumanTurn } = require('./transcripts.js');

const fx = (n) => path.join(__dirname, 'fixtures', n);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} !~ ${b}`);

test('single-bead session: one window, opener excluded from human turns, noise excluded, one denial', () => {
  const w = readSession(fx('single.jsonl'));
  assert.equal(w.length, 1);
  assert.equal(w[0].beadId, 'bw-aaaa');
  assert.equal(w[0].openedBy, '/bead');
  assert.equal(w[0].closedBy, 'bd-merge');
  assert.equal(w[0].humanTurns, 1); // typed turn only: not the /bead invocation, meta expansion, task-notification or stop-hook feedback
  assert.equal(w[0].hookDenials, 1);
});

test('single-bead session: wall time runs from opener to the closing command', () => {
  const w = readSession(fx('single.jsonl'))[0];
  assert.equal(w.wallMs, 90000); // opener is entry 0, bd-merge tool_use is entry 9, 10s apart
});

test('two-bead session: sequential windows with their own turns and denials', () => {
  const w = readSession(fx('two.jsonl'));
  assert.deepEqual(w.map((x) => [x.beadId, x.openedBy, x.closedBy, x.humanTurns, x.hookDenials]), [
    ['bw-bbbb', '/bead', 'bd-session-release', 2, 1],
    ['bw-cccc', 'bd-claim', 'session-end', 1, 2],
  ]); // the typed turn between the release and the second claim belongs to no window
});

test('released then resumed across two sessions: two windows, one bead, totals add up', () => {
  const w = readFiles([fx('resume1.jsonl'), fx('resume2.jsonl')]);
  assert.equal(w.length, 2);
  assert.deepEqual(w.map((x) => [x.sessionId, x.closedBy, x.humanTurns, x.hookDenials]), [
    ['resume1', 'bd-session-release', 1, 0],
    ['resume2', 'bd-merge', 2, 1],
  ]);
  const b = byBead(w);
  assert.equal(b.length, 1);
  assert.equal(b[0].beadId, 'bw-dddd');
  assert.equal(b[0].windows, 2);
  assert.equal(b[0].humanTurns, 3);
  assert.equal(b[0].hookDenials, 1);
  near(b[0].costUSD, 1.3);
});

test('cost: a snapshot between windows bounds each window, so cost is the exact delta', () => {
  const [a, b] = readSession(fx('two.jsonl'));
  assert.equal(a.costBasis, 'exact');
  near(a.costUSD, 2.0);
  assert.equal(b.costBasis, 'exact');
  near(b.costUSD, 0.5);
});

test('cost: no snapshot bounds the windows, so the session total is split by token share and marked approximate', () => {
  const [a, b] = readSession(fx('two-nosnap.jsonl'));
  assert.equal(a.costBasis, 'approximate');
  assert.equal(b.costBasis, 'approximate');
  near(a.costUSD, (2.0 * 330) / 870);
  near(b.costUSD, (2.0 * 540) / 870);
});

test('cost: a lone window takes the session total exactly', () => {
  const [w] = readSession(fx('single.jsonl'));
  assert.equal(w.costBasis, 'exact');
  near(w.costUSD, 1.5);
});

test('cost: a session with no cost-state entry has no cost, not zero', () => {
  const [w] = readSession(fx('edge.jsonl'));
  assert.equal(w.costUSD, null);
  assert.equal(w.costBasis, 'none');
});

test('tokens are summed per model, once per assistant message', () => {
  const [a, b] = readSession(fx('two.jsonl'));
  assert.deepEqual(a.tokens, { 'claude-opus-4-8': { input: 30, output: 300, cacheRead: 0, cacheCreation: 0 } });
  assert.deepEqual(b.tokens, { 'claude-sonnet-5-5': { input: 40, output: 500, cacheRead: 0, cacheCreation: 0 } }); // the text reply is two entries sharing one message id
});

test('a denied claim opens no window; a user rejection is not a hook denial; an unclosed window ends with the session', () => {
  const w = readSession(fx('edge.jsonl'));
  assert.equal(w.length, 1);
  assert.equal(w[0].beadId, 'bw-gggg');
  assert.equal(w[0].closedBy, 'session-end');
  assert.equal(w[0].humanTurns, 1);
  assert.equal(w[0].hookDenials, 0);
});

test('no output field contains message text from the fixtures', () => {
  const all = ['single', 'two', 'two-nosnap', 'resume1', 'resume2', 'edge'].flatMap((n) => readSession(fx(n + '.jsonl')));
  const out = JSON.stringify([all, byBead(all)]);
  assert.ok(!/SECRET/.test(out), 'fixture message text leaked into output');
  assert.ok(!/Claimed|released|merged|Denied/.test(out), 'tool result text leaked into output');
});

test('isHumanTurn: legacy entries without origin count unless they are system noise', () => {
  const u = (content, extra) => ({ type: 'user', isSidechain: false, message: { role: 'user', content }, ...extra });
  assert.equal(isHumanTurn(u('hello')), true);
  assert.equal(isHumanTurn(u([{ type: 'text', text: 'hello' }])), true);
  assert.equal(isHumanTurn(u('hello', { isMeta: true })), false);
  assert.equal(isHumanTurn(u('x', { origin: { kind: 'task-notification' } })), false);
  assert.equal(isHumanTurn(u('<local-command-stdout>x')), false);
  assert.equal(isHumanTurn(u('[Request interrupted by user]')), false);
  assert.equal(isHumanTurn(u([{ type: 'tool_result', tool_use_id: 't', content: 'x' }])), false);
  assert.equal(isHumanTurn(u('hello', { isSidechain: true })), false);
  assert.equal(isHumanTurn(u('hello', { isCompactSummary: true })), false);
  assert.equal(isHumanTurn(u('hello', { origin: { kind: 'human' } })), true);
});

test('unparseable lines are skipped, not fatal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tr-'));
  try {
    const f = path.join(dir, 's.jsonl');
    fs.writeFileSync(f, '{not json\n' + fs.readFileSync(fx('single.jsonl'), 'utf8'));
    assert.equal(readSession(f).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('permission stalls: prompt and rejection results count, hook denials do not, and are counted apart', () => {
  const [w] = readSession(fx('stalls.jsonl'));
  assert.equal(w.beadId, 'bw-eeee');
  assert.equal(w.permissionStalls, 2); // "requested permissions ... haven't granted" and "user doesn't want to take this action"
  assert.equal(w.hookDenials, 1); // the hook denial whose reason mentions "Permission to use" is a denial only
  assert.equal(readSession(fx('edge.jsonl'))[0].permissionStalls, 1); // toolDenialKind "user" without the stock wording
  assert.equal(readSession(fx('single.jsonl'))[0].permissionStalls, 0);
});

test('preTurns: human turns since the previous window closed (or session start), excluding the opening /bead', () => {
  assert.equal(readSession(fx('stalls.jsonl'))[0].preTurns, 2);
  assert.deepEqual(readSession(fx('two.jsonl')).map((x) => x.preTurns), [0, 1]); // the typed turn between the release and the second claim
});
