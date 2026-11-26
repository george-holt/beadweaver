import * as assert from 'assert';
import { AgentRun, GATHER_MODEL, cliAgentRunner, parseAgentOutput } from '../../../closeout/agentRunner';

const OK = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'hi',
  total_cost_usd: 0.0425,
  usage: { input_tokens: 12, output_tokens: 34, cache_read_input_tokens: 56, cache_creation_input_tokens: 78 },
};

suite('agentRunner (bw-stxq.7)', () => {
  test('parseAgentOutput returns total_cost_usd and usage when present', () => {
    const r = parseAgentOutput(JSON.stringify(OK));
    assert.deepStrictEqual(r, {
      ok: true,
      text: 'hi',
      costUsd: 0.0425,
      usage: { inputTokens: 12, outputTokens: 34, cacheReadTokens: 56, cacheCreationTokens: 78 },
    });
  });

  test('parseAgentOutput leaves cost and usage out when claude returned none', () => {
    assert.deepStrictEqual(parseAgentOutput(JSON.stringify({ type: 'result', is_error: false, result: 'hi' })), { ok: true, text: 'hi' });
    assert.deepStrictEqual(parseAgentOutput(JSON.stringify({ result: 'hi', total_cost_usd: 'x', usage: 3 })), { ok: true, text: 'hi' });
  });

  test('parseAgentOutput keeps the cost of a run that reported an error', () => {
    const r = parseAgentOutput(JSON.stringify({ ...OK, is_error: true, subtype: 'error_max_turns' }));
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.ok === false ? r.costUsd : undefined, 0.0425);
  });

  test('the runner records the cost and usage of every run, failed or not', async () => {
    const runs: AgentRun[] = [];
    const exec = (_exe: string, _args: string[], _opts: object, cb: (err: Error | null, stdout: string) => void): void => cb(null, JSON.stringify(OK));
    const runner = cliAgentRunner({ executable: 'claude', exec, record: (r) => runs.push(r), now: () => '2026-11-26T10:00:00.000Z' });
    const res = await runner.run({ model: GATHER_MODEL, prompt: 'p', cwd: '.', label: 'gather AC2', kind: 'closeout' });
    assert.strictEqual(res.ok, true);
    assert.deepStrictEqual(runs, [
      {
        at: '2026-11-26T10:00:00.000Z',
        kind: 'closeout',
        label: 'gather AC2',
        model: GATHER_MODEL,
        ok: true,
        costUsd: 0.0425,
        usage: { inputTokens: 12, outputTokens: 34, cacheReadTokens: 56, cacheCreationTokens: 78 },
      },
    ]);
  });

  test('a run with no cost in its output is still recorded, without a cost', async () => {
    const runs: AgentRun[] = [];
    const exec = (_e: string, _a: string[], _o: object, cb: (err: Error | null, stdout: string) => void): void => cb(new Error('boom'), '');
    const runner = cliAgentRunner({ executable: 'claude', exec, record: (r) => runs.push(r), now: () => 't' });
    const res = await runner.run({ model: GATHER_MODEL, prompt: 'p', cwd: '.', label: 'x' });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(runs.length, 1);
    assert.strictEqual(runs[0]!.ok, false);
    assert.strictEqual(runs[0]!.costUsd, undefined);
    assert.strictEqual(runs[0]!.kind, 'closeout');
  });
});
