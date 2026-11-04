import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { usageFromTranscript } from '../../dispatch/capacity';
import { readCostTimeline } from '../../dispatch/costTimeline';
import { parseActivity } from '../../dispatch/sessionActivity';

/**
 * Contract test for Claude Code's transcript format (bw-jztx.13), the way the bd contract suite (bw-auda.2) does
 * it for bd: the checked-in sample is real rows from Claude Code 2.1.317 (a dispatched session's own transcript),
 * scrubbed (ids, cwd, branch, prompt, command and tool output replaced; every key and the usage numbers kept).
 * The assertions are the fields our parsers read, so a Claude Code release that renames or retypes one fails here,
 * naming the field, instead of showing wrong costs in the cockpit.
 *
 * Named `.fake.test` so the unit tier runs it (src/test/suite/index.ts): it reads only the checked-in sample.
 * `cost-state` is the exception to "real": no transcript on the authoring machine (Claude Code 2.1.317) contains one,
 * so that row stays the synthetic shape in `with-cost-state.jsonl`, and is asserted separately below.
 */

const SAMPLE_VERSION = '2.1.317';
// Compiled to out/test/contracts; the fixture files stay under src/.
const SAMPLE = path.resolve(__dirname, '../../../src/test/fixtures/transcripts/claude-2.1.317.jsonl');

type Row = Record<string, any>;
const rows: Row[] = fs
  .readFileSync(SAMPLE, 'utf8')
  .split('\n')
  .filter((l) => l.trim() !== '')
  .map((l) => JSON.parse(l) as Row);

const assistants = rows.filter((r) => r.type === 'assistant');
const toolResults = rows.filter((r) => r.type === 'user' && r.toolUseResult !== undefined);

function field(row: Row, p: string): unknown {
  return p.split('.').reduce<any>((o, k) => (o === null || o === undefined ? undefined : o[k]), row);
}

function assertType(row: Row, p: string, type: 'string' | 'number' | 'boolean' | 'object' | 'array'): void {
  const v = field(row, p);
  const ok = type === 'array' ? Array.isArray(v) : type === 'object' ? typeof v === 'object' && v !== null && !Array.isArray(v) : typeof v === type;
  assert.ok(ok, `Claude Code transcript format: row ${row.uuid} field "${p}" should be ${type}, is ${JSON.stringify(v)}`);
}

suite('transcript format contract (bw-jztx.13)', () => {
  test(`the sample is Claude Code ${SAMPLE_VERSION}'s, and has the row kinds the parsers read`, () => {
    for (const r of rows) {
      assert.strictEqual(r.version, SAMPLE_VERSION, 'every sample row carries the version it came from');
    }
    assert.ok(assistants.length >= 2, 'at least a tool-calling and a final assistant row');
    assert.ok(toolResults.length >= 1, 'a tool_result user row');
  });

  test('assistant rows carry the fields costTimeline.ts reads', () => {
    for (const r of assistants) {
      for (const p of ['uuid', 'timestamp', 'message.id', 'message.model']) {
        assertType(r, p, 'string');
      }
      assert.ok(!Number.isNaN(Date.parse(r.timestamp)), 'timestamp parses as a date');
      assertType(r, 'isSidechain', 'boolean');
      assertType(r, 'message.usage', 'object');
      assertType(r, 'message.content', 'array');
      for (const p of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) {
        assertType(r, `message.usage.${p}`, 'number');
      }
      assertType(r, 'message.usage.cache_creation.ephemeral_1h_input_tokens', 'number');
      assertType(r, 'message.usage.cache_creation.ephemeral_5m_input_tokens', 'number');
      assertType(r, 'message.usage.output_tokens_details.thinking_tokens', 'number');
    }
    const withTool = assistants.find((r) => (r.message.content as Row[]).some((b) => b.type === 'tool_use'));
    assert.ok(withTool, 'a tool_use block exists');
    const block = (withTool.message.content as Row[]).find((b) => b.type === 'tool_use') as Row;
    assertType(block, 'name', 'string');
    assertType(block, 'input', 'object');
    assert.strictEqual(withTool.message.stop_reason, 'tool_use');
  });

  test('tool_result user rows link back to their call with the fields costTimeline.ts reads', () => {
    for (const r of toolResults) {
      assertType(r, 'timestamp', 'string');
      assertType(r, 'sourceToolAssistantUUID', 'string');
      assertType(r, 'message.content', 'array');
      const block = (r.message.content as Row[]).find((b) => b.type === 'tool_result') as Row;
      assert.ok(block, 'a tool_result block');
      assert.ok(typeof block.content === 'string' || Array.isArray(block.content), 'tool_result content is a string or an array of blocks');
      assert.ok(
        assistants.some((a) => a.uuid === r.sourceToolAssistantUUID),
        'sourceToolAssistantUUID names an assistant row (the row uuid, not the call id)',
      );
    }
  });

  test('the parsers read the sample into the numbers it holds', () => {
    const text = fs.readFileSync(SAMPLE, 'utf8');
    const timeline = readCostTimeline(text);
    assert.strictEqual(timeline.kind, 'ok', 'the real sample is readable, not "unreadable"');
    if (timeline.kind !== 'ok') {
      return;
    }
    assert.strictEqual(timeline.entries.length, 2, 'two API calls');
    const [call, final] = timeline.entries;
    assert.strictEqual(call.model, 'claude-sonnet-5-5');
    assert.strictEqual(call.inputTokens, 2);
    assert.strictEqual(call.outputTokens, 130);
    assert.strictEqual(call.cacheReadTokens, 28758);
    assert.strictEqual(call.cacheCreationTokens, 24040);
    assert.strictEqual(call.toolName, 'Bash');
    assert.strictEqual(call.stopReason, 'tool_use');
    assert.strictEqual(call.toolResultSize, 'scrubbed tool output'.length, 'the result is linked to the call that issued it');
    assert.strictEqual(final.toolName, undefined);
    assert.strictEqual(final.stopReason, 'end_turn');
    assert.strictEqual(timeline.aggregates.unpricedCallCount, 0, 'the model of the sample has a price');

    const activity = parseActivity(text);
    assert.deepStrictEqual(activity.latestAction, { verb: 'Running', target: 'scrubbed command' });
    assert.strictEqual(activity.lastOutputAt, Date.parse('2026-11-03T22:07:40.000Z'));
  });

  test('cost-state (synthetic: absent from every real 2.1.317 transcript) is read by usageFromTranscript', () => {
    const synthetic = fs.readFileSync(path.resolve(path.dirname(SAMPLE), 'with-cost-state.jsonl'), 'utf8');
    const usage = usageFromTranscript(synthetic);
    assert.ok(usage, 'the cost-state row is read');
    assert.strictEqual(usage?.total_cost_usd, 0.0123);
    assert.strictEqual(usageFromTranscript(fs.readFileSync(SAMPLE, 'utf8')), undefined, 'a real 2.1.317 transcript has no cost-state row, so no usage');
  });
});
