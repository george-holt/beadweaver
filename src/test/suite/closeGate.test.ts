import * as assert from 'assert';
import { agentCloseOf } from '../../gates/closeGate';
import { DEFAULT_GATES, modeProblem, resolveGatePolicy, type GateLayers } from '../../gates/policy';

suite('close gate (bw-kcwr)', () => {
  test('default: an agent\'s bd close asks the user', () => {
    const p = resolveGatePolicy({});
    assert.strictEqual(p.close.mode, 'human-before');
    assert.strictEqual(agentCloseOf(p.close), 'ask');
    assert.deepStrictEqual(DEFAULT_GATES.close.map((e) => e.mode), ['human-before']);
  });

  test('an automatic entry in any layer lets the session close without an ask; a repo lock keeps it asking', () => {
    const local: GateLayers = { local: { close: { entries: [{ type: 'human', mode: 'automatic' }] } } };
    assert.strictEqual(agentCloseOf(resolveGatePolicy(local).close), 'allow');
    const locked: GateLayers = { ...local, repo: { close: { entries: [{ type: 'human', mode: 'human-before' }], lock: { minimum: 'human-before' } } } };
    assert.strictEqual(agentCloseOf(resolveGatePolicy(locked).close), 'ask');
  });

  test('only human-before and automatic make sense at close; human-after and sampled are refused', () => {
    assert.strictEqual(modeProblem('close', 'automatic'), undefined);
    assert.strictEqual(modeProblem('close', 'human-before'), undefined);
    assert.match(modeProblem('close', 'sampled') ?? '', /not allowed at close/);
    assert.match(modeProblem('close', 'human-after') ?? '', /not allowed at close/);
  });

  test('an unreadable gate asks, never allows', () => {
    assert.strictEqual(agentCloseOf(undefined), 'ask');
  });
});
