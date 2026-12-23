import * as assert from 'assert';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { boundarySettings, LinuxBoundary, linuxBoundaryProblem, serverOf, SocketRelay } from '../../../dispatch/boundary';
import { isolationSettingsJson } from '../../../dispatch/isolation';

const temps: string[] = [];
function temp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-boundary-'));
  temps.push(dir);
  return dir;
}

/** A store's `.beads` folder. */
function store(metadata: Record<string, unknown>): string {
  const beads = temp();
  fs.writeFileSync(path.join(beads, 'metadata.json'), JSON.stringify(metadata));
  return beads;
}

suite('the Linux boundary (bw-dhns.7)', () => {
  teardown(() => {
    for (const dir of temps.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a missing program or a refused user namespace is a reason; both present and working is none', async () => {
    const run = (missing: string, bwrapStatus = 0) => async (cmd: string) => (cmd === missing ? { status: 1, missing: true } : { status: cmd === 'bwrap' ? bwrapStatus : 0 });
    assert.match(String(await linuxBoundaryProblem(run('bwrap'))), /bubblewrap.*not installed/);
    assert.match(String(await linuxBoundaryProblem(run('socat'))), /socat is not installed/);
    assert.match(String(await linuxBoundaryProblem(run('', 1))), /user namespace/);
    assert.strictEqual(await linuxBoundaryProblem(run('')), undefined);
  });

  test('the sandbox cannot be left, hides the folders given, and lets an embedded store be written', () => {
    const dir = store({ dolt_mode: 'embedded' });
    const home = temp();
    const hidden = temp();
    const { sandbox, env } = boundarySettings({ beadsDir: dir, beadweaverHome: home, hiddenPaths: [hidden, path.join(hidden, 'absent'), 'relative'] });
    assert.deepStrictEqual([sandbox.enabled, sandbox.failIfUnavailable, sandbox.allowUnsandboxedCommands, sandbox.network.allowAllUnixSockets], [true, true, false, true]);
    assert.deepStrictEqual(sandbox.filesystem.denyRead, [hidden.replace(/\\/g, '/')]);
    const cache = path.join(home, 'sandbox', 'npm-cache').replace(/\\/g, '/');
    const beads = dir.replace(/\\/g, '/');
    assert.deepStrictEqual(sandbox.filesystem.allowWrite, [cache, `${beads}/bw-media`, `${beads}/embeddeddolt`]);
    assert.deepStrictEqual(env, { npm_config_cache: cache });
  });

  test('a server store gets no write allowance in the store, and reaches it through the socket', () => {
    const dir = store({ dolt_mode: 'server' });
    const { sandbox, env } = boundarySettings({ beadsDir: dir, beadweaverHome: temp(), hiddenPaths: [], socket: '/s/x.sock' });
    assert.ok(!sandbox.filesystem.allowWrite.some((p: string) => p.endsWith('embeddeddolt') || p === dir.replace(/\\/g, '/')), sandbox.filesystem.allowWrite.join());
    assert.strictEqual(env.BEADS_DOLT_SERVER_SOCKET, '/s/x.sock');
  });

  test('switched off, only the resume of a bead recorded linux is still bounded (bw-dhns.6)', async () => {
    const dir = store({ dolt_mode: 'embedded' });
    const home = temp();
    const boundary = new LinuxBoundary(() => ({ beadsDir: dir, beadweaverHome: home, hiddenPaths: [], off: true }), 'linux', async () => undefined);
    await boundary.unavailable();
    assert.strictEqual(boundary.settings(), undefined);
    assert.strictEqual(boundary.settings(true), undefined, 'recorded by an earlier session, and this one is new');
    assert.strictEqual(boundary.settings(false, true), undefined);
    assert.ok(boundary.settings(true, true));
  });

  test('the server is read from the store: its port file first, then metadata', () => {
    assert.strictEqual(serverOf(store({ dolt_mode: 'embedded' })), undefined);
    const dir = store({ dolt_mode: 'server', dolt_server_port: 3307 });
    assert.deepStrictEqual(serverOf(dir)!(), { host: '127.0.0.1', port: 3307 });
    fs.writeFileSync(path.join(dir, 'dolt-server.port'), '4111\n');
    assert.deepStrictEqual(serverOf(dir)!(), { host: '127.0.0.1', port: 4111 });
  });

  test('the settings file carries the sandbox and its environment beside the isolation keys', () => {
    const boundary = boundarySettings({ beadsDir: store({ dolt_mode: 'embedded' }), beadweaverHome: temp(), hiddenPaths: [] });
    const written = JSON.parse(isolationSettingsJson('/home/u', undefined, boundary));
    assert.deepStrictEqual(written.claudeMdExcludes, ['/home/u/.claude/CLAUDE.md']);
    assert.strictEqual(written.sandbox.enabled, true);
    assert.ok(written.env.npm_config_cache);
  });

  test('the relay forwards a socket to the port the server has now, and a second window shares it', async () => {
    const dir = temp();
    const socket = process.platform === 'win32' ? `\\\\.\\pipe\\bw-relay-${path.basename(dir)}` : path.join(dir, 'r.sock');
    const answering = async (word: string): Promise<net.Server> => {
      const server = net.createServer((c) => c.end(word));
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
      return server;
    };
    const ask = () =>
      new Promise<string>((resolve, reject) => {
        let got = '';
        net.connect(socket).on('data', (d) => (got += d)).on('end', () => resolve(got)).on('error', reject);
      });
    const first = await answering('one');
    const second = await answering('two');
    let port = (first.address() as net.AddressInfo).port;
    const relay = new SocketRelay(socket, () => ({ host: '127.0.0.1', port }));
    const other = new SocketRelay(socket, () => ({ host: '127.0.0.1', port }));
    try {
      assert.strictEqual(await relay.ensure(), undefined);
      assert.strictEqual(await other.ensure(), undefined);
      assert.strictEqual(await ask(), 'one');
      port = (second.address() as net.AddressInfo).port;
      assert.strictEqual(await ask(), 'two');
      relay.close();
      assert.strictEqual(await other.ensure(), undefined);
      assert.strictEqual(await ask(), 'two', 'the other window takes the socket over');
    } finally {
      relay.close();
      other.close();
      first.close();
      second.close();
    }
  });
});
