import * as assert from 'assert';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { askPipe } from '../../../dispatch/permissions';

// bw-qjxw.1 AC2: scripts/dispatch/permission-server.js (the stdio MCP server a dispatched session asks through)
// against a fake extension host listening on the session's pipe.

const repo = path.resolve(__dirname, '../../../../');
const SERVER = path.join(repo, 'scripts', 'dispatch', 'permission-server.js');

interface Decision {
  behavior: 'allow' | 'deny';
  updatedInput?: Record<string, unknown>;
  updatedPermissions?: unknown[];
  message?: string;
}
interface AskRequest {
  tool_name: string;
  input: Record<string, unknown>;
  tool_use_id?: string;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const server = require(SERVER) as { askHost(pipe: string, req: AskRequest, opts: { deadlineMs: number; retryMs: number }): Promise<Decision> };

const REQ: AskRequest = { tool_name: 'Bash', input: { command: 'node --test t.test.js', description: 'run it' }, tool_use_id: 'toolu_01' };
const FAST = { deadlineMs: 5000, retryMs: 50 };

/** A fake host: each connection's first line goes to `onAsk`, which answers with a line, or drops the socket by returning 'drop'. */
function host(pipe: string, onAsk: (req: AskRequest) => Decision | 'drop'): Promise<{ seen: AskRequest[]; close(): Promise<void> }> {
  const seen: AskRequest[] = [];
  const sockets = new Set<net.Socket>();
  const srv = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    let buf = '';
    sock.on('data', (d) => {
      buf += d.toString();
      const i = buf.indexOf('\n');
      if (i < 0) {
        return;
      }
      const req = JSON.parse(buf.slice(0, i)) as AskRequest;
      seen.push(req);
      const answer = onAsk(req);
      if (answer === 'drop') {
        sock.destroy();
      } else {
        sock.end(JSON.stringify(answer) + '\n');
      }
    });
  });
  return new Promise((resolve) =>
    srv.listen(pipe, () =>
      resolve({
        seen,
        close: () =>
          new Promise<void>((done) => {
            sockets.forEach((s) => s.destroy());
            srv.close(() => done());
          }),
      }),
    ),
  );
}

const newPipe = () => askPipe(randomUUID(), process.platform, os.tmpdir());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

suite('permission-server.js (bw-qjxw.1)', () => {
  test('it is packaged in the vsix: .vscodeignore un-ignores it after ignoring scripts/**', () => {
    const lines = fs.readFileSync(path.join(repo, '.vscodeignore'), 'utf8').split(/\r?\n/);
    const ignored = lines.indexOf('scripts/**');
    const kept = lines.indexOf('!scripts/dispatch/permission-server.js');
    assert.ok(ignored >= 0 && kept > ignored, `kept at ${kept}, ignored at ${ignored}`);
  });

  test('AC2: allow returns updatedInput — the host\'s edit if it made one', async () => {
    const pipe = newPipe();
    const h = await host(pipe, (req) => ({ behavior: 'allow', updatedInput: { ...req.input, command: 'node --test edited.test.js' } }));
    try {
      const d = await server.askHost(pipe, REQ, FAST);
      assert.deepStrictEqual(d, { behavior: 'allow', updatedInput: { command: 'node --test edited.test.js', description: 'run it' } });
      assert.deepStrictEqual(h.seen, [REQ], 'the ask reaches the host as one JSON line');
    } finally {
      await h.close();
    }
  });

  test('AC2: allow without an edit returns the input unchanged, and passes updatedPermissions through', async () => {
    const pipe = newPipe();
    const rules = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'node --test:*' }], behavior: 'allow', destination: 'session' }];
    const h = await host(pipe, () => ({ behavior: 'allow', updatedPermissions: rules }));
    try {
      assert.deepStrictEqual(await server.askHost(pipe, REQ, FAST), { behavior: 'allow', updatedInput: REQ.input, updatedPermissions: rules });
    } finally {
      await h.close();
    }
  });

  test('AC2: deny returns the host\'s message', async () => {
    const pipe = newPipe();
    const h = await host(pipe, () => ({ behavior: 'deny', message: 'The Beadweaver user denied Bash: node --test t.test.js.' }));
    try {
      assert.deepStrictEqual(await server.askHost(pipe, REQ, FAST), { behavior: 'deny', message: 'The Beadweaver user denied Bash: node --test t.test.js.' });
    } finally {
      await h.close();
    }
  });

  test('AC2: host absent, then present within the deadline, gets the ask and its answer is returned', async () => {
    const pipe = newPipe();
    const asked = server.askHost(pipe, REQ, FAST);
    await sleep(300);
    const h = await host(pipe, () => ({ behavior: 'allow' }));
    try {
      assert.deepStrictEqual(await asked, { behavior: 'allow', updatedInput: REQ.input });
      assert.strictEqual(h.seen.length, 1);
    } finally {
      await h.close();
    }
  });

  test('AC2: host absent past the deadline denies, telling the session to hand off needs-input', async () => {
    const started = Date.now();
    const d = await server.askHost(newPipe(), REQ, { deadlineMs: 400, retryMs: 50 });
    assert.strictEqual(d.behavior, 'deny');
    assert.match(d.message ?? '', /not reachable/);
    assert.match(d.message ?? '', /needs-input/);
    assert.match(d.message ?? '', /node --test t\.test\.js/, 'names the action it refused');
    assert.ok(Date.now() - started >= 400, 'it waited out the deadline');
  });

  test('AC2: host drops mid-ask; a new host on the same pipe gets the same tool_use_id and answers it', async () => {
    const pipe = newPipe();
    const first = await host(pipe, () => 'drop');
    const asked = server.askHost(pipe, REQ, FAST);
    while (first.seen.length === 0) {
      await sleep(20);
    }
    await first.close();
    const second = await host(pipe, () => ({ behavior: 'deny', message: 'no' }));
    try {
      assert.deepStrictEqual(await asked, { behavior: 'deny', message: 'no' });
      assert.strictEqual(second.seen[0]?.tool_use_id, 'toolu_01');
    } finally {
      await second.close();
    }
  });

  test('the deadline runs from when the host was last there, not from the start of the ask (a human may take long)', async () => {
    const pipe = newPipe();
    // The first host holds the ask for twice the deadline, then goes away without answering.
    const held: net.Socket[] = [];
    const slow = net.createServer((sock) => void held.push(sock));
    await new Promise<void>((r) => slow.listen(pipe, () => r()));
    const asked = server.askHost(pipe, REQ, { deadlineMs: 300, retryMs: 50 });
    await sleep(600);
    held.forEach((s) => s.destroy());
    await new Promise<void>((r) => slow.close(() => r()));
    await sleep(100);
    const back = await host(pipe, () => ({ behavior: 'allow' }));
    try {
      assert.deepStrictEqual(await asked, { behavior: 'allow', updatedInput: REQ.input });
    } finally {
      await back.close();
    }
  });

  test('speaks MCP over stdio: initialize, tools/list with approve, tools/call returns the decision as text', async function () {
    this.timeout(15000);
    const pipe = newPipe();
    const h = await host(pipe, () => ({ behavior: 'allow' }));
    const child = spawn(process.execPath, [SERVER], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', BW_ASK_PIPE: pipe, BW_ASK_DEADLINE_MS: '2000' },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const replies = new Map<number, { result?: Record<string, unknown>; error?: unknown }>();
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, i)) as { id: number; result?: Record<string, unknown> };
        replies.set(m.id, m);
        buf = buf.slice(i + 1);
      }
    });
    const send = (m: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    const reply = async (id: number) => {
      while (!replies.has(id)) {
        await sleep(20);
      }
      return replies.get(id)!;
    };
    try {
      send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
      const init = await reply(1);
      assert.strictEqual(init.result?.protocolVersion, '2025-06-18');
      assert.deepStrictEqual(init.result?.capabilities, { tools: {} });
      send({ method: 'notifications/initialized' });
      send({ id: 2, method: 'tools/list' });
      const tools = (await reply(2)).result?.tools as { name: string }[];
      assert.deepStrictEqual(tools.map((t) => t.name), ['approve']);
      send({ id: 3, method: 'tools/call', params: { name: 'approve', arguments: REQ } });
      const call = (await reply(3)).result as { content: { type: string; text: string }[] };
      assert.strictEqual(call.content[0].type, 'text');
      assert.deepStrictEqual(JSON.parse(call.content[0].text), { behavior: 'allow', updatedInput: REQ.input });
      send({ id: 4, method: 'no/such' });
      assert.ok((await reply(4)).error, 'an unknown method is an error, not a silent success');
    } finally {
      child.kill();
      await h.close();
    }
  });
});
