import * as assert from 'assert';
import { endsOnAssistantTurn, lastAssistantText, lineOfTurn, renderTranscript, transcriptPath } from '../../../views/sessionOutput';

// Local-time constructors, so the expected HH:MM:SS is the same in any timezone.
const at = (h: number, m: number, s = 0) => new Date(2026, 9, 9, h, m, s);
const stamp = (d: Date) => d.toISOString();

const assistant = (d: Date, block: object) => ({ type: 'assistant', timestamp: stamp(d), message: { role: 'assistant', content: [block] } });
const user = (d: Date, content: unknown) => ({ type: 'user', timestamp: stamp(d), message: { role: 'user', content } });
const toolUse = (d: Date, id: string, name: string, input: object) => assistant(d, { type: 'tool_use', id, name, input });
const toolResult = (d: Date, id: string, content: string, isError = false) =>
  user(d, [{ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }]);
const jsonl = (...rows: object[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

suite('lastAssistantText (bw-cbqz.4)', () => {
  test('the last assistant row with text, in full; tool calls, user rows and a half-written last line are skipped', () => {
    const text =
      jsonl(assistant(at(10, 0, 1), { type: 'text', text: 'first' }), assistant(at(10, 0, 2), { type: 'text', text: ' Re-queue the merge.\nIt was contention. ' }), toolUse(at(10, 0, 3), 't1', 'Bash', { command: 'ls' }), user(at(10, 0, 4), 'go')) +
      '{"type":"assis';
    assert.strictEqual(lastAssistantText(text), 'Re-queue the merge.\nIt was contention.');
  });

  test('a session that said nothing: undefined', () => {
    assert.strictEqual(lastAssistantText(jsonl(user(at(10, 0, 0), 'go'), toolUse(at(10, 0, 1), 't1', 'Bash', { command: 'ls' }))), undefined);
    assert.strictEqual(lastAssistantText(''), undefined);
  });
});

suite('endsOnAssistantTurn (bw-tagp)', () => {
  const row = (o: object) => JSON.stringify(o);
  const ask = row({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'AskUserQuestion', input: {} }] } });
  const result = row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'g', content: 'Ripgrep search timed out' }] } });
  const apiRequest = row({ type: 'system', subtype: 'api-request' });

  test('a transcript ending on a tool result and an api-request, with no reply, did not ask anything', () => {
    assert.strictEqual(endsOnAssistantTurn([ask, result, apiRequest].join('\n')), false);
  });

  test('a transcript ending on an assistant text or tool call (a question) did ask', () => {
    assert.strictEqual(endsOnAssistantTurn([result, ask].join('\n')), true);
    assert.strictEqual(endsOnAssistantTurn([result, row({ type: 'assistant', message: { content: [{ type: 'text', text: 'Which one?' }] } })].join('\n')), true);
  });

  test('no conversation rows, or garbage, is unknown', () => {
    assert.strictEqual(endsOnAssistantTurn(`not json\n${apiRequest}\n`), undefined);
  });
});

suite('lineOfTurn: explain cost (bw-uzkw.4 AC1)', () => {
  test('explain cost: a cited turn opens at the first rendered line of that turn or later, counting user and assistant rows', () => {
    const text = jsonl(
      user(at(10, 0, 0), 'go'), // turn 1: renders nothing
      assistant(at(10, 0, 1), { type: 'text', text: 'first' }), // turn 2: line 0
      toolUse(at(10, 0, 2), 't1', 'Bash', { command: 'ls' }), // turn 3: line 1
      toolResult(at(10, 0, 3), 't1', 'a'), // turn 4: renders nothing
      assistant(at(10, 0, 4), { type: 'text', text: 'last' }), // turn 5: line 2
    );
    assert.deepStrictEqual([1, 2, 3, 4, 5].map((t) => lineOfTurn(text, t, at(10, 0, 5))), [0, 0, 1, 2, 2]);
    assert.strictEqual(lineOfTurn(text, 99, at(10, 0, 5)), 2, 'past the end: the last line');
  });
});

suite('renderTranscript (bw-eekp AC1)', () => {
  test('a tool_use with its tool_result is one line: time, tool, command, short result', () => {
    const text = jsonl(toolUse(at(10, 0, 5), 't1', 'Bash', { command: 'npm test' }), toolResult(at(10, 0, 9), 't1', 'ok\n12 passing\nmore'));
    assert.deepStrictEqual(renderTranscript(text, at(10, 0, 10)), ['10:00:05  Bash  npm test  → ok']);
  });

  test('a tool_use with no tool_result yet says "waiting on <tool>"', () => {
    const text = jsonl(toolUse(at(10, 0, 5), 't1', 'Read', { file_path: 'src/a.ts' }));
    assert.deepStrictEqual(renderTranscript(text, at(10, 0, 6)), ['10:00:05  Read  src/a.ts  → waiting on Read']);
  });

  test('an erroring tool_result is marked as an error', () => {
    const text = jsonl(toolUse(at(10, 0, 5), 't1', 'Edit', { file_path: 'x.ts' }), toolResult(at(10, 0, 6), 't1', 'denied by hook', true));
    assert.deepStrictEqual(renderTranscript(text, at(10, 0, 7)), ['10:00:05  Edit  x.ts  → error: denied by hook']);
  });

  test('assistant text is a line, thinking and bookkeeping records are skipped', () => {
    const text = jsonl(
      { type: 'queue-operation', operation: 'enqueue', timestamp: stamp(at(9, 59)) },
      assistant(at(10, 0, 1), { type: 'thinking', thinking: '' }),
      assistant(at(10, 0, 2), { type: 'text', text: 'Checking the premise.\nSecond line.' }),
      { type: 'attachment', timestamp: stamp(at(10, 0, 3)), attachment: {} },
    );
    assert.deepStrictEqual(renderTranscript(text, at(10, 0, 4)), ['10:00:02  Checking the premise.']);
  });

  test('a quiet period beyond the threshold ends with "no activity for N min"; within it, nothing is added', () => {
    const text = jsonl(toolUse(at(10, 0, 0), 't1', 'Bash', { command: 'ls' }), toolResult(at(10, 0, 1), 't1', 'a'));
    assert.deepStrictEqual(renderTranscript(text, at(10, 4, 59), 5), ['10:00:00  Bash  ls  → a']);
    assert.deepStrictEqual(renderTranscript(text, at(10, 7, 30), 5), ['10:00:00  Bash  ls  → a', 'no activity for 7 min']);
  });

  test('a pending tool and a quiet period show both', () => {
    const text = jsonl(toolUse(at(10, 0, 0), 't1', 'Bash', { command: 'npm test' }));
    assert.deepStrictEqual(renderTranscript(text, at(10, 6, 0), 5), ['10:00:00  Bash  npm test  → waiting on Bash', 'no activity for 6 min']);
  });

  test('a half-written last line and an empty file render without throwing', () => {
    const good = JSON.stringify(assistant(at(10, 0, 2), { type: 'text', text: 'hi' }));
    assert.deepStrictEqual(renderTranscript(good + '\n{"type":"assis', at(10, 0, 3)), ['10:00:02  hi']);
    assert.deepStrictEqual(renderTranscript('', at(10, 0, 3)), []);
  });

  test('long commands and results are cut to one short line', () => {
    const text = jsonl(toolUse(at(10, 0, 0), 't1', 'Bash', { command: 'x'.repeat(500) }), toolResult(at(10, 0, 1), 't1', 'y'.repeat(500)));
    const [line] = renderTranscript(text, at(10, 0, 2));
    assert.ok(line.length < 400 && line.includes('…'), line);
  });
});

suite('transcriptPath (bw-eekp)', () => {
  test('encodes the worktree path the way Claude Code names its project directories', () => {
    assert.strictEqual(
      transcriptPath('C:/Users/G/.claude', 'C:/Users/G/source/beadweaver/.beads/worktrees/bw-vczt.2', 'abc-123').replace(/\\/g, '/'),
      'C:/Users/G/.claude/projects/C--Users-G-source-beadweaver--beads-worktrees-bw-vczt-2/abc-123.jsonl',
    );
  });
});
