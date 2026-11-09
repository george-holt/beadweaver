import * as assert from 'assert';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { askPipe } from '../../../dispatch/permissions';
import { Issue } from '../../../backend/types';
import { AskDecision, denial, describeAsk, fromInteractionResponse, liveAskSessions, PendingAsk, PermissionBroker, toInteraction } from '../../../dispatch/permissionBroker';

// bw-qjxw.1: the extension-host side of a dispatched session's permission asks. The client is the shipped
// permission-server.js itself, so the two ends are tested against each other.

const repo = path.resolve(__dirname, '../../../../');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const server = require(path.join(repo, 'scripts', 'dispatch', 'permission-server.js')) as {
  askHost(pipe: string, req: object, opts: { deadlineMs: number; retryMs: number }): Promise<AskDecision>;
};

const pipeFor = (session: string) => askPipe(session, process.platform, os.tmpdir());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const REQ = { tool_name: 'Bash', input: { command: 'node --test t.test.js' }, tool_use_id: 'toolu_01' };
const ask = (session: string, req: object = REQ) => server.askHost(pipeFor(session), req, { deadlineMs: 3000, retryMs: 50 });

async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (cond()) {
      return;
    }
    await sleep(10);
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** Connects and sends one ask line, without waiting for an answer: a session that can vanish. */
function rawAsk(session: string, req: object = REQ): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(pipeFor(session), () => {
      sock.write(JSON.stringify(req) + '\n');
      resolve(sock);
    });
    sock.on('error', reject);
  });
}

suite('PermissionBroker (bw-qjxw.1)', () => {
  let broker: PermissionBroker;
  setup(() => {
    broker = new PermissionBroker(pipeFor);
  });
  teardown(() => broker.dispose());

  test('an ask on a session pipe becomes a pending ask naming its bead, tool and input; the answer reaches the session', async () => {
    const s = randomUUID();
    await broker.listen('bw-a', s);
    let changes = 0;
    broker.onDidChange(() => changes++);
    const answered = ask(s);
    await until(() => broker.pending().length === 1, 'the ask');
    const p = broker.pending()[0];
    assert.deepStrictEqual([p.beadId, p.sessionId, p.toolUseId, p.toolName, p.input], ['bw-a', s, 'toolu_01', 'Bash', REQ.input]);
    assert.strictEqual(broker.answer('bw-a', 'toolu_01', { behavior: 'allow' }), true);
    assert.deepStrictEqual(await answered, { behavior: 'allow', updatedInput: REQ.input });
    assert.deepStrictEqual(broker.pending(), []);
    assert.ok(changes >= 2, 'a change when the ask arrives and when it is answered');
  });

  test('a deny is returned to the session with its message', async () => {
    const s = randomUUID();
    await broker.listen('bw-a', s);
    const answered = ask(s);
    await until(() => broker.pending().length === 1, 'the ask');
    broker.answer('bw-a', 'toolu_01', { behavior: 'deny', message: 'The Beadweaver user denied it.' });
    assert.deepStrictEqual(await answered, { behavior: 'deny', message: 'The Beadweaver user denied it.' });
  });

  test('a session that goes away withdraws its ask, and a late answer is dropped (returns false)', async () => {
    const s = randomUUID();
    await broker.listen('bw-a', s);
    const sock = await rawAsk(s);
    await until(() => broker.pending().length === 1, 'the ask');
    sock.destroy();
    await until(() => broker.pending().length === 0, 'the withdrawal');
    assert.strictEqual(broker.answer('bw-a', 'toolu_01', { behavior: 'allow' }), false);
  });

  test('an answer to an unknown ask is dropped', () => {
    assert.strictEqual(broker.answer('bw-nope', 'toolu_x', { behavior: 'allow' }), false);
  });

  test('two asks of one session are pending side by side and answered independently', async () => {
    const s = randomUUID();
    await broker.listen('bw-a', s);
    const one = ask(s, { ...REQ, tool_use_id: 'toolu_1' });
    const two = ask(s, { ...REQ, tool_use_id: 'toolu_2', input: { command: 'npm run lint' } });
    await until(() => broker.pending().length === 2, 'both asks');
    broker.answer('bw-a', 'toolu_2', { behavior: 'deny', message: 'no' });
    assert.deepStrictEqual(await two, { behavior: 'deny', message: 'no' });
    assert.deepStrictEqual(broker.pending().map((p) => p.toolUseId), ['toolu_1']);
    broker.answer('bw-a', 'toolu_1', { behavior: 'allow' });
    assert.strictEqual((await one).behavior, 'allow');
  });

  test('reload: reconcile listens for every live dispatched session, and an ask re-sent to the new host is answered', async () => {
    const s = randomUUID();
    const old = new PermissionBroker(pipeFor);
    await old.listen('bw-a', s);
    const answered = ask(s);
    await until(() => old.pending().length === 1, 'the ask at the old host');
    old.dispose();
    // The new window's host: it knows the session only from the bead's dispatch_session.
    await broker.reconcile([{ beadId: 'bw-a', sessionId: s }]);
    await until(() => broker.pending().length === 1, 'the re-sent ask at the new host');
    assert.strictEqual(broker.pending()[0].toolUseId, 'toolu_01');
    broker.answer('bw-a', 'toolu_01', { behavior: 'allow' });
    assert.strictEqual((await answered).behavior, 'allow');
  });

  test('reconcile stops listening for a bead once seen live and no longer live, but keeps a launch not yet seen', async () => {
    const seen = randomUUID();
    const launched = randomUUID();
    await broker.reconcile([{ beadId: 'bw-a', sessionId: seen }]);
    await broker.listen('bw-b', launched);
    await broker.reconcile([]);
    assert.deepStrictEqual(broker.listening(), [{ beadId: 'bw-b', sessionId: launched }]);
  });

  test('close stops listening for a bead and withdraws its asks', async () => {
    const s = randomUUID();
    await broker.listen('bw-a', s);
    await rawAsk(s);
    await until(() => broker.pending().length === 1, 'the ask');
    broker.close('bw-a');
    assert.deepStrictEqual(broker.pending(), []);
    assert.deepStrictEqual(broker.listening(), []);
  });

  test('a new session for a bead replaces the old pipe', async () => {
    const a = randomUUID();
    const b = randomUUID();
    await broker.listen('bw-a', a);
    await broker.listen('bw-a', b);
    assert.deepStrictEqual(broker.listening(), [{ beadId: 'bw-a', sessionId: b }]);
    await assert.rejects(rawAsk(a), 'the old pipe is closed');
  });

  test('listening twice for the same session is one listener', async () => {
    const s = randomUUID();
    await broker.listen('bw-a', s);
    await broker.listen('bw-a', s);
    assert.strictEqual(broker.listening().length, 1);
  });
});

suite('ask helpers (bw-qjxw.1)', () => {
  const SESSION = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const issue = (id: string, labels: string[], session?: string): Issue => ({
    id,
    title: id,
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    labels,
    dependencies: [],
    metadata: session === undefined ? {} : { dispatch_session: session },
  });

  test('live sessions: a running or retrying bead with a recorded dispatch_session; nothing else', () => {
    const live = liveAskSessions([
      issue('bw-a', ['dispatch-running'], SESSION),
      issue('bw-b', ['dispatch-retrying'], SESSION),
      issue('bw-c', ['dispatch-needs-input'], SESSION),
      issue('bw-d', ['dispatch-running']),
      issue('bw-e', ['dispatch-running'], 'not a uuid'),
      { ...issue('bw-f', ['dispatch-running'], SESSION), status: 'closed' },
    ]);
    assert.deepStrictEqual(live, [
      { beadId: 'bw-a', sessionId: SESSION },
      { beadId: 'bw-b', sessionId: SESSION },
    ]);
  });

  const ask = (toolName: string, input: Record<string, unknown>): PendingAsk => ({ beadId: 'bw-a', sessionId: SESSION, toolUseId: 't', toolName, input });

  test('an ask is described by its tool and its command, else its file, else its input', () => {
    assert.strictEqual(describeAsk(ask('Bash', { command: 'node --test t.test.js', description: 'x' })), 'Bash: node --test t.test.js');
    assert.strictEqual(describeAsk(ask('Edit', { file_path: 'C:/elsewhere/a.ts', old_string: 'a' })), 'Edit: C:/elsewhere/a.ts');
    assert.strictEqual(describeAsk(ask('WebFetch', { url: 'https://x' })), 'WebFetch: {"url":"https://x"}');
    assert.ok(describeAsk(ask('X', { blob: 'y'.repeat(1000) })).length <= 210, 'long input is cut');
  });

  test('a denial names the action and tells the session to hand off needs-input rather than retry', () => {
    const d = denial(ask('Bash', { command: 'node --test t.test.js' }), 'denied');
    assert.deepStrictEqual(d, {
      behavior: 'deny',
      message: 'The human denied Bash: node --test t.test.js. The agent does not retry it; if it cannot continue without it, it hands off needs-input naming it.',
    });
  });
});

suite('interaction shape (bw-smgt.3)', () => {
  const SESSION = '11111111-1111-1111-1111-111111111111';
  const approvalAsk: PendingAsk = { beadId: 'bw-a', sessionId: SESSION, toolUseId: 't1', toolName: 'Bash', input: { command: 'npm test' } };
  const QUESTION_INPUT = { questions: [{ question: 'Which approach?', header: 'Approach', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }] };
  const questionAsk: PendingAsk = { beadId: 'bw-q', sessionId: SESSION, toolUseId: 't2', toolName: 'AskUserQuestion', input: QUESTION_INPUT };

  test('the broker maps an approval ask to the shape: request id, session, kind, prompt and plain Allow/Deny options', () => {
    assert.deepStrictEqual(toInteraction(approvalAsk), {
      requestId: 't1',
      session: { beadId: 'bw-a', sessionId: SESSION },
      kind: 'approval',
      prompt: 'npm test',
      options: [{ label: 'Allow' }, { label: 'Deny' }],
    });
  });

  test('the broker maps a question ask to the shape: its first question and that question\'s own options', () => {
    assert.deepStrictEqual(toInteraction(questionAsk), {
      requestId: 't2',
      session: { beadId: 'bw-q', sessionId: SESSION },
      kind: 'question',
      prompt: 'Which approach?',
      options: [{ label: 'A' }, { label: 'B' }],
    });
  });

  // Each round-trip test below opens a real OS pipe and uses its own session id, not the shared SESSION
  // constant above: dispose() closes the previous server without awaiting the OS actually releasing the
  // pipe name, so reusing one pipe name across sequential tests race a stale server for the next connection
  // and the new broker's `until(... 'the ask')` times out (bw-ctkn.4 verify, 2026-10-18).

  test('an approval answer round-trips to the session: Allow sends the original input back unchanged', async () => {
    const session = randomUUID();
    const broker = new PermissionBroker(pipeFor);
    await broker.listen('bw-a', session);
    const answered = ask(session, { tool_name: 'Bash', input: { command: 'npm test' }, tool_use_id: 't1' });
    await until(() => broker.pending().length === 1, 'the ask');
    const decision = fromInteractionResponse(broker.pending()[0], { action: 'Allow' });
    assert.strictEqual(broker.answer('bw-a', 't1', decision), true);
    assert.deepStrictEqual(await answered, { behavior: 'allow', updatedInput: { command: 'npm test' } });
    broker.dispose();
  });

  test('a question answer round-trips to the session: the chosen option becomes the question\'s answer', async () => {
    const session = randomUUID();
    const broker = new PermissionBroker(pipeFor);
    await broker.listen('bw-q', session);
    const answered = ask(session, { tool_name: 'AskUserQuestion', input: QUESTION_INPUT, tool_use_id: 't2' });
    await until(() => broker.pending().length === 1, 'the ask');
    const decision = fromInteractionResponse(broker.pending()[0], { action: 'B' });
    assert.strictEqual(broker.answer('bw-q', 't2', decision), true);
    assert.deepStrictEqual(await answered, { behavior: 'allow', updatedInput: { ...QUESTION_INPUT, answers: { 'Which approach?': 'B' } } });
    broker.dispose();
  });

  test('a Deny answer round-trips as a denial naming the ask, for either kind', async () => {
    const session = randomUUID();
    const broker = new PermissionBroker(pipeFor);
    await broker.listen('bw-a', session);
    const answered = ask(session, { tool_name: 'Bash', input: { command: 'npm test' }, tool_use_id: 't1' });
    await until(() => broker.pending().length === 1, 'the ask');
    broker.answer('bw-a', 't1', fromInteractionResponse(broker.pending()[0], { action: 'Deny' }));
    const d = (await answered) as AskDecision;
    assert.strictEqual(d.behavior, 'deny');
    broker.dispose();
  });
});
