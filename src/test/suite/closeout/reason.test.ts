import * as assert from 'assert';
import { AgentRequest, AgentResult, AgentRunner, REASON_MODEL } from '../../../closeout/agentRunner';
import { CloseoutBundle, gatherEvidence, RawBead, sourceFromBeads } from '../../../closeout/evidence';
import { gatherWithAgents } from '../../../closeout/gatherAgents';
import { caseAgainst, caseFor, parseCaseReply, parseSynthReply, reasonAboutCloseout, synthesize } from '../../../closeout/reason';

/** AC1 has script evidence; AC2 has a child without any; AC3 has no child at all. */
function fixtureBeads(): RawBead[] {
  return [
    { id: 'fx-epic', title: 'Fixture epic', issue_type: 'epic', status: 'open', acceptance_criteria: '1. Widgets render\n2. Widgets rename\n3. Widgets export' },
    { id: 'fx-epic.1', title: 'Render (AC1)', status: 'closed', parent: 'fx-epic', close_reason: 'npm test exit 0 (12 passing).' },
    { id: 'fx-epic.2', title: 'Rename (AC2)', status: 'closed', parent: 'fx-epic', close_reason: 'Done' },
  ];
}

const FOR = 'CASE-FOR-MARKER-91';
const AGAINST = 'CASE-AGAINST-MARKER-47';

const json = (o: unknown): AgentResult => ({ ok: true, text: 'Result:\n```json\n' + JSON.stringify(o) + '\n```' });
const caseOf = (marker: string) => (n: number): unknown => ({ n, points: [{ text: `${marker} point for AC${n}`, ref: 'src/widgets.ts:1' }] });

/** Records every request, in order; a reasoner replies by its label, the synthesizer by `synth`. */
function stubRunner(synth: (r: AgentRequest) => AgentResult): AgentRunner & { calls: AgentRequest[] } {
  const calls: AgentRequest[] = [];
  return {
    calls,
    run: async (r) => {
      calls.push(r);
      if (r.label === 'case for') {
        return json({ criteria: [1, 2, 3].map(caseOf(FOR)) });
      }
      if (r.label === 'case against') {
        return json({ criteria: [1, 2, 3].map(caseOf(AGAINST)) });
      }
      return synth(r);
    },
  };
}

const verdictsReply = (rows: unknown[]): AgentResult => json({ verdicts: rows });
const row = (n: number, verdict: string, evidence: unknown[] = [{ text: 'cited', ref: 'src/widgets.ts:1' }]): unknown => ({ n, verdict, reasoning: `because ${n}`, evidence });

suite('closeout reason (bw-msxj.7)', () => {
  let bundle: CloseoutBundle;
  setup(() => {
    bundle = gatherEvidence('fx-epic', sourceFromBeads(fixtureBeads()), { repoRoot: process.cwd(), now: () => new Date('2026-10-27T00:00:00Z') });
  });

  test('neither reasoner sees the other: their recorded prompts carry only the bundle, the synthesizer sees both cases', async () => {
    const runner = stubRunner(() => verdictsReply([row(1, 'met'), row(2, 'unclear'), row(3, 'not met')]));
    await reasonAboutCloseout(bundle, runner, { repoRoot: '/repo' });

    const byLabel = new Map(runner.calls.map((c) => [c.label, c]));
    const forCall = byLabel.get('case for') as AgentRequest;
    const againstCall = byLabel.get('case against') as AgentRequest;
    const synthCall = byLabel.get('synthesize') as AgentRequest;
    assert.strictEqual(runner.calls.length, 3);
    assert.ok(forCall.prompt.includes('Widgets rename'), 'the for-reasoner is given the criteria');
    assert.ok(!forCall.prompt.includes(AGAINST) && !forCall.prompt.includes('case against'), forCall.prompt);
    assert.ok(!againstCall.prompt.includes(FOR) && !againstCall.prompt.includes('case for'), againstCall.prompt);
    assert.ok(synthCall.prompt.includes(FOR) && synthCall.prompt.includes(AGAINST), 'the synthesizer reconciles both');
    // Both reasoners run before the synthesizer, so neither could have waited on the other's reply.
    assert.strictEqual(runner.calls[2].label, 'synthesize');
  });

  test('the independence is in the signature: each reasoner takes the bundle and a runner, nothing from the other', async () => {
    const runner = stubRunner(() => verdictsReply([]));
    assert.strictEqual(caseFor.length, 3);
    assert.strictEqual(caseAgainst.length, 3);
    const a = await caseFor(bundle, runner, { repoRoot: '/repo' });
    const b = await caseAgainst(bundle, runner, { repoRoot: '/repo' });
    assert.ok(a.ok && b.ok);
    assert.ok(synthesize.length >= 4, 'only the synthesizer takes both cases');
  });

  test('every reasoner and the synthesizer run on the opus model', async () => {
    const runner = stubRunner(() => verdictsReply([row(1, 'met'), row(2, 'met'), row(3, 'met')]));
    await reasonAboutCloseout(bundle, runner, { repoRoot: '/repo' });
    assert.strictEqual(REASON_MODEL, 'claude-opus-5-5');
    assert.deepStrictEqual(runner.calls.map((c) => [c.label, c.model, c.cwd]).sort(), [
      ['case against', 'claude-opus-5-5', '/repo'],
      ['case for', 'claude-opus-5-5', '/repo'],
      ['synthesize', 'claude-opus-5-5', '/repo'],
    ]);
  });

  test('one verdict per AC, each citing evidence; an AC with no evidence cannot be met', async () => {
    // The synthesizer says "met" for all three, AC3 (no child, nothing gathered) with no citation, and omits nothing.
    const runner = stubRunner(() => verdictsReply([row(1, 'met'), row(2, 'met', []), row(3, 'met', [])]));
    const out = await reasonAboutCloseout(bundle, runner, { repoRoot: '/repo' });

    assert.deepStrictEqual(out.verdicts.map((v) => v.n), [1, 2, 3]);
    assert.deepStrictEqual(out.verdicts.map((v) => v.verdict), ['met', 'unclear', 'unclear'], 'met without a cited item is unclear');
    assert.ok(out.verdicts[0].evidence.length >= 1 && out.verdicts[0].evidence[0].ref === 'src/widgets.ts:1');
    assert.ok(out.verdicts[1].reasoning.includes('no cited evidence'), out.verdicts[1].reasoning);
  });

  test('a cited item does not make an AC with no evidence in the bundle met', async () => {
    // AC3 has no child and no gathered items: a hallucinated citation still cannot make it met.
    const runner = stubRunner(() => verdictsReply([row(1, 'met'), row(2, 'unclear'), row(3, 'met')]));
    const out = await reasonAboutCloseout(bundle, runner, { repoRoot: '/repo' });
    assert.strictEqual(out.verdicts[2].verdict, 'unclear');
    assert.ok(out.verdicts[2].reasoning.includes('no evidence'), out.verdicts[2].reasoning);
  });

  test('gathered agent evidence counts as evidence for met', async () => {
    const gathered = await gatherWithAgents(bundle, { run: async (r) => json({ evidence: [{ text: `f ${r.label}`, ref: 'src/w.ts:3' }] }) }, { repoRoot: '/repo' });
    const runner = stubRunner(() => verdictsReply([row(1, 'met'), row(2, 'met'), row(3, 'met')]));
    const out = await reasonAboutCloseout(gathered, runner, { repoRoot: '/repo' });
    assert.deepStrictEqual(out.verdicts.map((v) => v.verdict), ['met', 'met', 'met']);
  });

  test('a missing or invalid verdict row becomes unclear, never met', async () => {
    const runner = stubRunner(() => verdictsReply([row(1, 'met'), row(2, 'fantastic')]));
    const out = await reasonAboutCloseout(bundle, runner, { repoRoot: '/repo' });
    assert.deepStrictEqual(out.verdicts.map((v) => v.verdict), ['met', 'unclear', 'unclear']);
  });

  test('a failed synthesizer yields unclear for every AC with the error, and a failed reasoner is recorded', async () => {
    const runner: AgentRunner = { run: async (r) => (r.label === 'case against' ? { ok: false, error: 'boom' } : r.label === 'case for' ? json({ criteria: [] }) : { ok: false, error: 'synth down' }) };
    const out = await reasonAboutCloseout(bundle, runner, { repoRoot: '/repo' });
    assert.deepStrictEqual(out.verdicts.map((v) => v.verdict), ['unclear', 'unclear', 'unclear']);
    assert.ok(out.verdicts.every((v) => v.reasoning.includes('synth down')));
    assert.strictEqual(out.against.ok, false);
  });

  test('parsers reject replies that are not the asked-for JSON', () => {
    assert.strictEqual(parseCaseReply('no json'), undefined);
    assert.strictEqual(parseSynthReply('{"verdicts": 3}'), undefined);
    assert.deepStrictEqual(parseCaseReply('{"criteria":[{"n":2,"points":[{"text":"t"}]}]}'), [{ n: 2, points: [{ text: 't' }] }]);
  });
});
