import * as assert from 'assert';
import { ChildProcess, execFileSync, spawn, type StdioOptions } from 'child_process';
import { runBd } from '../fakes/realBd';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { checkStore, detectStorageProfile, parseDoltShow } from '../../backend/storageProfile';
import { BackendError, BackendErrorKind } from '../../backend/types';

/**
 * The version-sensitive facts the adapter was built on, re-measured against whatever bd is installed (bw-qntb):
 * what `bd init` writes to metadata.json per storage mode (detectStorageProfile), `bd dolt show --json`'s shape
 * (checkStore), bd's failure text for each down/denied case (classifyBdFailure, via BdBackend's own error mapping),
 * an un-truncated `bd list`, and `bd list` outside a workspace. They were first captured on bd 1.2.2
 * (docs/spikes/dolt-storage-modes.md); a bd upgrade that changes one fails here instead of in a user's cockpit.
 *
 * Runs in the integration tier's sealed HOME, so bd's user-level config and shared-server directory are scratch.
 * The shared-server topology is NOT exercised: its fixed port 3308 is machine-wide, and a test server there would
 * collide with (or be) a real shared store. The "remote" server is a scratch `dolt sql-server` on a free loopback
 * port, as in the spike. Each case logs bd's captured message so the docs can quote the version it was seen on.
 */
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

/** dolt is a real dolt.exe on PATH, so it needs no shell; bd goes through the shared helper (bw-ecuc). */
function installed(cmd: string): string | undefined {
  try {
    const stdio: StdioOptions = ['ignore', 'pipe', 'ignore'];
    return (cmd === 'bd' ? runBd(['version'], { stdio }) : execFileSync(cmd, ['version'], { encoding: 'utf8', stdio })).trim();
  } catch {
    return undefined;
  }
}

function bd(args: string[], cwd: string, env: Record<string, string> = {}): string {
  return runBd(args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...ENV, ...env } });
}

function gitRepo(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', '.'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

async function waitForPort(port: number, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const ok = await new Promise<boolean>((resolve) => {
      const c = net.connect(port, '127.0.0.1');
      c.once('connect', () => (c.destroy(), resolve(true)));
      c.once('error', () => resolve(false));
    });
    if (ok) {
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`dolt sql-server did not listen on ${port} within ${ms} ms`);
}

/** Runs a read through the real adapter and returns the BackendError it maps bd's failure to. */
async function failure(dir: string, env: Record<string, string> = {}): Promise<BackendError> {
  try {
    await new BdBackend(dir, execBd, async () => ({ ...ENV, ...env })).list();
  } catch (e) {
    assert.ok(e instanceof BackendError, `a BackendError, got ${String(e)}`);
    return e;
  }
  throw new Error('the read succeeded; expected it to fail');
}

function expectKind(e: BackendError, kind: BackendErrorKind, label: string): void {
  console.log(`[bw-qntb] ${label}: kind=${e.kind} :: ${e.message.replace(/\s+/g, ' ').slice(0, 400)}`);
  assert.strictEqual(e.kind, kind, e.message);
}

function metadata(dir: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(dir, '.beads', 'metadata.json'), 'utf8'));
}

suite('bd version-sensitive facts against the installed bd (bw-qntb)', function () {
  this.timeout(180000);
  let root = '';
  let bdVersion: string | undefined;

  suiteSetup(function () {
    bdVersion = installed('bd');
    if (!bdVersion) {
      console.log('SKIPPED: bd is not installed');
      this.skip();
    }
    console.log(`[bw-qntb] ${bdVersion}; dolt: ${installed('dolt') ?? 'not installed'}`);
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bdfacts-'));
  });

  suiteTeardown(() => {
    if (root) {
      try {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // A just-stopped dolt can hold its files a moment on Windows; a leftover sealed temp dir goes with the run.
      }
    }
  });

  test('outside any workspace, bd list --json exits 0 and prints [] (why no-workspace is detected by .beads/)', () => {
    const empty = fs.mkdtempSync(path.join(root, 'nows-'));
    const out = bd(['list', '--json'], empty);
    console.log(`[bw-qntb] list outside a workspace: ${out.trim().slice(0, 200)}`);
    assert.deepStrictEqual(JSON.parse(out), []);
  });

  suite('embedded', () => {
    let dir = '';
    suiteSetup(() => {
      dir = gitRepo(path.join(root, 'emb'));
      bd(['init', '--prefix', 'ee', '--non-interactive'], dir);
    });

    test('metadata says embedded, detectStorageProfile agrees, and bd dolt show --json parses with no mismatch', async () => {
      const meta = metadata(dir);
      console.log(`[bw-qntb] embedded metadata.json keys: ${Object.keys(meta).sort().join(',')}`);
      assert.strictEqual(detectStorageProfile(dir).mode, 'embedded');
      const shown = parseDoltShow(bd(['dolt', 'show', '--json'], dir));
      assert.ok(shown, 'bd dolt show --json still has database (string) and embedded (boolean)');
      assert.strictEqual(shown.embedded, true);
      assert.strictEqual(await checkStore(detectStorageProfile(dir), (a, c) => execBd(a, c, undefined, ENV)), undefined);
    });

    test('bd list --json with no --limit is not truncated at 50', async () => {
      const graph = path.join(root, 'graph.json');
      const nodes = Array.from({ length: 60 }, (_, i) => ({ key: `n${i}`, title: `bulk ${i}`, type: 'task', priority: 2 }));
      fs.writeFileSync(graph, JSON.stringify({ nodes }));
      bd(['create', '--graph', graph, '--json'], dir);
      const all = await new BdBackend(dir, execBd, async () => ENV).list();
      const open = JSON.parse(bd(['list', '--json'], dir)) as unknown[];
      console.log(`[bw-qntb] 60 created: BdBackend.list() ${all.length}, plain bd list --json ${open.length}`);
      assert.strictEqual(all.length, 60);
      assert.strictEqual(open.length, 60);
    });
  });

  suite('per-repo managed server (bd init --server)', () => {
    let dir = '';
    suiteSetup(function () {
      if (!installed('dolt')) {
        this.skip();
      }
      dir = gitRepo(path.join(root, 'srv'));
      bd(['init', '--server', '--prefix', 'pp', '--non-interactive'], dir);
    });
    suiteTeardown(() => {
      try {
        if (dir) bd(['dolt', 'stop'], dir);
      } catch {
        // already stopped
      }
    });

    test('metadata has dolt_mode server and no dolt_server_host, so the profile is local-service per-repo', async () => {
      const meta = metadata(dir);
      console.log(`[bw-qntb] per-repo metadata.json: ${JSON.stringify(meta)}`);
      assert.strictEqual(meta.dolt_mode, 'server');
      assert.strictEqual(meta.dolt_server_host, undefined);
      const profile = detectStorageProfile(dir);
      assert.deepStrictEqual([profile.mode, profile.service?.topology], ['local-service', 'per-repo']);
      assert.strictEqual(await checkStore(profile, (a, c) => execBd(a, c, undefined, ENV)), undefined);
      assert.deepStrictEqual(await new BdBackend(dir, execBd, async () => ENV).list(), []);
    });
  });

  suite('external server (a scratch dolt sql-server on loopback)', () => {
    let server: ChildProcess | undefined;
    let port = 0;
    let rr = '';

    suiteSetup(async function () {
      if (!installed('dolt')) {
        this.skip();
      }
      const data = path.join(root, 'remote');
      fs.mkdirSync(data, { recursive: true });
      port = await freePort();
      server = spawn('dolt', ['sql-server', '--host', '127.0.0.1', '--port', String(port)], { cwd: data, windowsHide: true, stdio: 'ignore' });
      await waitForPort(port, 30000);
      rr = gitRepo(path.join(root, 'rr'));
      bd(['init', '--server', '--external', '--server-host', '127.0.0.1', '--server-port', String(port), '--server-user', 'root', '--prefix', 'rr', '--non-interactive'], rr);
      bd(['create', 'seed', '--json'], rr);
    });
    suiteTeardown(() => {
      server?.kill();
    });

    test('metadata carries dolt_server_host, so the profile is remote-service; checkStore sees no mismatch', async () => {
      const meta = metadata(rr);
      console.log(`[bw-qntb] external metadata.json: ${JSON.stringify(meta)}`);
      const profile = detectStorageProfile(rr);
      assert.deepStrictEqual([profile.mode, profile.service?.host], ['remote-service', '127.0.0.1']);
      assert.strictEqual(await checkStore(profile, (a, c) => execBd(a, c, undefined, ENV)), undefined);
    });

    test('a wrong password maps to access-denied', async () => {
      expectKind(await failure(rr, { BEADS_DOLT_PASSWORD: 'wrong' }), 'access-denied', 'wrong password');
    });

    test('a database the server does not have maps to database-not-found', async () => {
      expectKind(await failure(rr, { BEADS_DOLT_SERVER_DATABASE: 'nosuchdb' }), 'database-not-found', 'missing database');
    });

    test('an unroutable host maps to unreachable (i/o timeout)', async () => {
      expectKind(await failure(rr, { BEADS_DOLT_SERVER_HOST: '10.255.255.1' }), 'unreachable', 'blackholed host');
    });

    // bd 1.2.2 let the second init re-stamp the database, locking the FIRST project out (spike Q3); 1.3.1 keeps the
    // first project's id, so it is the second one that is refused.
    test('a second project initialised on the same database is refused (identity-mismatch); the first still reads', async () => {
      const g3 = gitRepo(path.join(root, 'g3'));
      bd(['init', '--server', '--external', '--server-host', '127.0.0.1', '--server-port', String(port), '--server-user', 'root', '--prefix', 'rr', '--non-interactive'], g3);
      console.log(`[bw-qntb] g3 project_id ${String(metadata(g3).project_id)} vs rr ${String(metadata(rr).project_id)}`);
      expectKind(await failure(g3), 'identity-mismatch', 'identity mismatch (second project)');
      assert.strictEqual((await new BdBackend(rr, execBd, async () => ENV).list()).length, 1, "the first project still reads its own bead");
    });

    test('a stopped server (connection refused) maps to unreachable', async () => {
      server?.kill();
      await new Promise((r) => setTimeout(r, 1000));
      expectKind(await failure(rr), 'unreachable', 'server stopped');
    });
  });
});
