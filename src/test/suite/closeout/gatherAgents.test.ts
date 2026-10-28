import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { agentArgs, AgentRequest, AgentResult, AgentRunner, GATHER_MODEL, parseAgentOutput, READ_ONLY_TOOLS } from '../../../closeout/agentRunner';
import { CloseoutBundle, gatherEvidence, RawBead, sourceFromBeads, validateBundle } from '../../../closeout/evidence';
import { evidenceGaps, GATHER_FAILED, gatherWithAgents, parseGathererReply, validateGatheredBundle } from '../../../closeout/gatherAgents';

/** AC1 has script evidence (a verification sentence); AC2's child has none; AC3 has no child at all. */
function fixtureBeads(): RawBead[] {
  return [
    { id: 'fx-epic', title: 'Fixture epic', issue_type: 'epic', status: 'open', acceptance_criteria: '1. Widgets render\n2. Widgets rename\n3. Widgets export' },
    { id: 'fx-epic.1', title: 'Render (AC1)', status: 'closed', parent: 'fx-epic', close_reason: 'npm test exit 0 (12 passing).' },
    { id: 'fx-epic.2', title: 'Rename (AC2)', status: 'closed', parent: 'fx-epic', close_reason: 'Done' },
  ];
}

/** Records every request; answers from `reply` (a function of the request). */
function stubRunner(reply: (r: AgentRequest) => AgentResult | Promise<AgentResult>): AgentRunner & { calls: AgentRequest[] } {
  const calls: AgentRequest[] = [];
  return {
    calls,
    run: async (r) => {
      calls.push(r);
      return reply(r);
    },
  };
}

const okReply = (items: unknown[]): AgentResult => ({ ok: true, text: 'Here is what I found:\n```json\n' + JSON.stringify({ evidence: items }) + '\n```' });

suite('closeout gather agents (bw-msxj.6)', () => {
  let repo: string;
  let bundle: CloseoutBundle;
  setup(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-closeout-gather-'));
    bundle = gatherEvidence('fx-epic', sourceFromBeads(fixtureBeads()), { repoRoot: repo, now: () => new Date('2026-10-27T00:00:00Z') });
  });
  teardown(() => fs.rmSync(repo, { recursive: true, force: true }));

  test('the gaps are the criteria no child carries evidence for', () => {
    assert.deepStrictEqual(evidenceGaps(bundle).map((c) => c.n), [2, 3]);
  });

  test('each AC gap yields one gatherer call on the sonnet model, and results merge into the bundle tagged with their source', async () => {
    const runner = stubRunner((r) => okReply([{ text: `found for ${r.label}`, ref: 'src/widgets.ts:10' }, { text: 'no ref' }]));
    const out = await gatherWithAgents(bundle, runner, { repoRoot: repo });

    assert.strictEqual(GATHER_MODEL, 'claude-sonnet-5-5');
    assert.deepStrictEqual(runner.calls.map((c) => [c.label, c.model, c.cwd]), [
      ['gather AC2', 'claude-sonnet-5-5', repo],
      ['gather AC3', 'claude-sonnet-5-5', repo],
    ]);
    assert.ok(runner.calls[0].prompt.includes('Widgets rename') && runner.calls[0].prompt.includes('fx-epic.2'), runner.calls[0].prompt);
    assert.ok(runner.calls[1].prompt.includes('No child bead names this criterion'), runner.calls[1].prompt);

    assert.strictEqual(out.criteria[0].gathered, undefined, 'AC1 had script evidence: no agent ran for it');
    assert.deepStrictEqual(out.criteria[0], bundle.criteria[0], 'script evidence is left as it was');
    assert.deepStrictEqual(out.criteria[1].gathered, {
      source: 'agent:gatherer:claude-sonnet-5-5',
      status: 'gathered',
      items: [{ text: 'found for gather AC2', ref: 'src/widgets.ts:10' }, { text: 'no ref' }],
    });
    assert.strictEqual(out.criteria[2].gathered?.source, 'agent:gatherer:claude-sonnet-5-5');
    assert.deepStrictEqual(out.criteria[1].children, bundle.criteria[1].children);
    assert.strictEqual((bundle.criteria[1] as { gathered?: unknown }).gathered, undefined, 'the input bundle is not mutated');
    assert.deepStrictEqual(validateBundle(out), []);
    assert.deepStrictEqual(validateGatheredBundle(out), []);
  });

  test("a runner failure leaves the bundle valid and marks the AC 'gather failed' rather than passing", async () => {
    const runner = stubRunner((r) => {
      if (r.label === 'gather AC2') {
        return { ok: false, error: 'gather AC2: claude is not on PATH' };
      }
      throw new Error('spawn EINVAL');
    });
    const out = await gatherWithAgents(bundle, runner, { repoRoot: repo });

    assert.strictEqual(runner.calls.length, 2, 'a failure does not stop the remaining gaps');
    for (const [i, error] of [
      [1, 'gather AC2: claude is not on PATH'],
      [2, 'gather AC3: spawn EINVAL'],
    ] as const) {
      const g = out.criteria[i].gathered;
      assert.strictEqual(g?.status, GATHER_FAILED);
      assert.strictEqual(g?.status, "gather failed");
      assert.deepStrictEqual(g?.items, [], 'a failure carries no evidence');
      assert.strictEqual(g?.error, error);
      assert.strictEqual(g?.source, 'agent:gatherer:claude-sonnet-5-5');
    }
    assert.deepStrictEqual(validateBundle(out), []);
    assert.deepStrictEqual(validateGatheredBundle(out), []);
  });

  test("a reply that is not the asked-for JSON is 'gather failed', not an empty pass", async () => {
    const out = await gatherWithAgents(bundle, stubRunner(() => ({ ok: true, text: 'Looks done to me.' })), { repoRoot: repo });
    assert.strictEqual(out.criteria[1].gathered?.status, GATHER_FAILED);
    assert.match(out.criteria[1].gathered?.error ?? '', /not the asked-for JSON/);
    assert.deepStrictEqual(validateGatheredBundle(out), []);
  });

  test('validateGatheredBundle names a malformed gathered field', () => {
    const bad = { ...bundle, criteria: bundle.criteria.map((c, i) => (i === 1 ? { ...c, gathered: { source: '', status: 'maybe', items: [{}] } } : c)) };
    const errors = validateGatheredBundle(bad);
    assert.ok(errors.some((e) => /criteria\[1\]\.gathered\.source/.test(e)), errors.join('\n'));
    assert.ok(errors.some((e) => /criteria\[1\]\.gathered\.status/.test(e)), errors.join('\n'));
    assert.ok(errors.some((e) => /criteria\[1\]\.gathered\.items/.test(e)), errors.join('\n'));
  });

  test('parseGathererReply reads the JSON object out of a fenced reply and drops malformed items', () => {
    assert.deepStrictEqual(parseGathererReply('x {"evidence":[{"text":"a","ref":"b"},{"nope":1},{"text":"c","ref":""}]} y'), [{ text: 'a', ref: 'b' }, { text: 'c' }]);
    assert.strictEqual(parseGathererReply('{"other":[]}'), undefined);
    assert.strictEqual(parseGathererReply('nothing'), undefined);
  });

  test('the runner argv is a headless, read-only, isolated call on the requested model', () => {
    const args = agentArgs({ model: GATHER_MODEL, prompt: 'p', cwd: repo, label: 'l' }, 'C:/tmp/iso.json');
    assert.deepStrictEqual(args.slice(0, 8), ['-p', 'p', '--model', 'claude-sonnet-5-5', '--output-format', 'json', '--permission-mode', 'default']);
    const allowed = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--setting-sources'));
    assert.deepStrictEqual(allowed, READ_ONLY_TOOLS);
    assert.ok(!allowed.some((t) => /^(Edit|Write)/.test(t)), 'no write tool');
    assert.deepStrictEqual(args.slice(args.indexOf('--setting-sources')), ['--setting-sources', 'project,local', '--settings', 'C:/tmp/iso.json']);
  });

  test('parseAgentOutput takes the result text and reports an error result as a failure', () => {
    assert.deepStrictEqual(parseAgentOutput(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'hi' })), { ok: true, text: 'hi' });
    assert.strictEqual(parseAgentOutput(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, result: 'x' })).ok, false);
    assert.strictEqual(parseAgentOutput('not json').ok, false);
  });
});
