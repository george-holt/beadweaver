import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BackendError } from '../../../backend/types';
import { checkStore, classifyBdFailure, databaseDir, detectStorageProfile, ensureReady, secretKey, setDoltPassword, spawnEnv, STORE_RECOVERY, StorageProfile, workspaceEnv } from '../../../backend/storageProfile';
import { messageFor } from '../../../views/backendMessages';

function checkout(metadata: Record<string, unknown> | undefined, config?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-storage-'));
  fs.mkdirSync(path.join(dir, '.beads'));
  if (metadata) {
    fs.writeFileSync(path.join(dir, '.beads', 'metadata.json'), JSON.stringify(metadata));
  }
  if (config !== undefined) {
    fs.writeFileSync(path.join(dir, '.beads', 'config.yaml'), config);
  }
  return dir;
}

const base = { database: 'dolt', backend: 'dolt', dolt_database: 'proj', project_id: 'pid-1' };

suite('storage profile: detect', () => {
  test('embedded: dolt_mode embedded, no service', () => {
    const dir = checkout({ ...base, dolt_mode: 'embedded' });
    const p = detectStorageProfile(dir);
    assert.strictEqual(p.mode, 'embedded');
    assert.strictEqual(p.database, 'proj');
    assert.strictEqual(p.projectId, 'pid-1');
    assert.strictEqual(p.service, undefined);
    assert.strictEqual(p.root, dir);
  });

  test('a missing dolt_mode is read as embedded', () => {
    assert.strictEqual(detectStorageProfile(checkout({ project_id: 'x', dolt_database: 'd' })).mode, 'embedded');
  });

  test('Gas City proxied-server: not embedded (observed city metadata.json shape)', () => {
    // docs/spikes/gas-dolt-topology.md Q1/Q4: gc's own managed per-city Dolt server; the
    // literal shape observed from a scratch city's .beads/metadata.json (dolt_database "hq").
    const p = detectStorageProfile(checkout({ database: 'dolt', backend: 'dolt', dolt_database: 'hq', dolt_mode: 'proxied-server' }));
    assert.notStrictEqual(p.mode, 'embedded');
    assert.strictEqual(p.database, 'hq');
  });

  test('local service, per-repo: server mode, no host, no shared flag', () => {
    const p = detectStorageProfile(checkout({ ...base, dolt_mode: 'server' }, 'sync.remote: "git+https://x"\n'));
    assert.strictEqual(p.mode, 'local-service');
    assert.strictEqual(p.service?.topology, 'per-repo');
  });

  test('local service, shared: dolt.shared-server true in config.yaml', () => {
    const p = detectStorageProfile(checkout({ ...base, dolt_mode: 'server' }, '# c\ndolt.shared-server: true\n'));
    assert.strictEqual(p.mode, 'local-service');
    assert.strictEqual(p.service?.topology, 'shared');
  });

  test('local service, shared: the nested dolt: / shared-server: true form counts too', () => {
    const p = detectStorageProfile(checkout({ ...base, dolt_mode: 'server' }, 'dolt:\n  shared-server: true\n'));
    assert.strictEqual(p.service?.topology, 'shared');
  });

  test('dolt.shared-server false (or commented out) is not shared', () => {
    assert.strictEqual(detectStorageProfile(checkout({ ...base, dolt_mode: 'server' }, 'dolt.shared-server: false\n')).service?.topology, 'per-repo');
    assert.strictEqual(detectStorageProfile(checkout({ ...base, dolt_mode: 'server' }, '# dolt.shared-server: true\n')).service?.topology, 'per-repo');
  });

  test('remote service: a persisted dolt_server_host; host and user kept, port deliberately dropped', () => {
    const p = detectStorageProfile(
      checkout({ ...base, dolt_mode: 'server', dolt_server_host: 'db.example.com', dolt_server_port: 3407, dolt_server_user: 'bwuser' }),
    );
    assert.strictEqual(p.mode, 'remote-service');
    assert.deepStrictEqual(p.service, { topology: 'external', host: 'db.example.com', user: 'bwuser', tls: undefined });
    assert.ok(!('port' in (p.service ?? {})));
  });

  test('a loopback external host is still remote (the spike\'s simulated remote)', () => {
    assert.strictEqual(detectStorageProfile(checkout({ ...base, dolt_mode: 'server', dolt_server_host: '127.0.0.1' })).mode, 'remote-service');
  });

  test('tls comes from dolt_server_tls when metadata carries it', () => {
    const p = detectStorageProfile(checkout({ ...base, dolt_mode: 'server', dolt_server_host: 'h', dolt_server_tls: true }));
    assert.strictEqual(p.service?.tls, true);
  });

  test('no .beads/metadata.json: embedded default with empty identity, not a throw', () => {
    const p = detectStorageProfile(checkout(undefined));
    assert.strictEqual(p.mode, 'embedded');
    assert.strictEqual(p.projectId, undefined);
  });

  test('unparseable metadata.json is a no-profile result, not a throw', () => {
    const dir = checkout(undefined);
    fs.writeFileSync(path.join(dir, '.beads', 'metadata.json'), '{ nope');
    assert.strictEqual(detectStorageProfile(dir).mode, 'embedded');
  });

  test('worktree: root resolves to the main checkout via the git common dir; profile still read', () => {
    const main = checkout({ ...base, dolt_mode: 'server' }, 'dolt.shared-server: true\n');
    fs.mkdirSync(path.join(main, '.git', 'worktrees', 'wt1'), { recursive: true });
    fs.writeFileSync(path.join(main, '.git', 'worktrees', 'wt1', 'commondir'), '../..\n');
    const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-storage-wt-'));
    fs.mkdirSync(path.join(wt, '.beads'));
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'wt1').replace(/\\/g, '/')}\n`);
    fs.copyFileSync(path.join(main, '.beads', 'metadata.json'), path.join(wt, '.beads', 'metadata.json'));
    fs.copyFileSync(path.join(main, '.beads', 'config.yaml'), path.join(wt, '.beads', 'config.yaml'));
    const p = detectStorageProfile(wt);
    assert.strictEqual(fs.realpathSync(p.root), fs.realpathSync(main));
    assert.strictEqual(p.service?.topology, 'shared');
  });
});

suite('storage profile: spawn env', () => {
  const remote: StorageProfile = { mode: 'remote-service', root: 'r', database: 'd', projectId: 'p', service: { topology: 'external', host: 'h', user: 'u', tls: true } };
  const local: StorageProfile = { mode: 'local-service', root: 'r', database: 'd', projectId: 'p', service: { topology: 'per-repo' } };
  const embedded: StorageProfile = { mode: 'embedded', root: 'r', database: 'd', projectId: 'p' };

  test('remote: password and TLS go in, nothing else', () => {
    assert.deepStrictEqual(spawnEnv(remote, { password: 's3cret' }), { BEADS_DOLT_PASSWORD: 's3cret', BEADS_DOLT_SERVER_TLS: 'true' });
  });

  test('remote without a stored password: no BEADS_DOLT_PASSWORD key at all', () => {
    assert.ok(!('BEADS_DOLT_PASSWORD' in spawnEnv(remote, {})));
  });

  test('local service and embedded never receive the password, even if one is supplied', () => {
    assert.deepStrictEqual(spawnEnv(local, { password: 'x' }), {});
    assert.deepStrictEqual(spawnEnv(embedded, { password: 'x' }), {});
  });

  test('remote without tls leaves BEADS_DOLT_SERVER_TLS unset', () => {
    const noTls = { ...remote, service: { topology: 'external' as const, host: 'h' } };
    assert.ok(!('BEADS_DOLT_SERVER_TLS' in spawnEnv(noTls, { password: 'p' })));
  });
});

suite('storage profile: classify bd failures', () => {
  const cases: [string, string][] = [
    ["Error 1045 (28000): Access denied for user 'bwuser'", 'access-denied'],
    ['tls: failed to verify certificate: x509: certificate signed by unknown authority', 'tls'],
    ['server does not allow insecure connections, client must use SSL/TLS', 'tls'],
    ['Dolt server unreachable at 127.0.0.1:3308 … Try: bd dolt start', 'unreachable'],
    ['dial tcp 10.255.255.1:3407: i/o timeout', 'unreachable'],
    ['database "hd" not found on Dolt server at 127.0.0.1:3308 … The server is serving a different data directory', 'database-not-found'],
    ['PROJECT IDENTITY MISMATCH — refusing to connect: local project ID a422', 'identity-mismatch'],
  ];
  for (const [text, kind] of cases) {
    test(`${kind}: ${text.slice(0, 40)}`, () => assert.strictEqual(classifyBdFailure(text), kind));
  }

  test('anything else is undefined (stays command-failed)', () => {
    assert.strictEqual(classifyBdFailure('invalid status: blocked'), undefined);
  });

  test('identity mismatch wins over the address text it also contains', () => {
    assert.strictEqual(classifyBdFailure('PROJECT IDENTITY MISMATCH at 127.0.0.1:3308 database "aa" not found'), 'identity-mismatch');
  });
});

suite('storage profile: per-workspace env provider', () => {
  const remoteMeta = { ...base, dolt_mode: 'server', dolt_server_host: 'db.example.com', dolt_server_tls: true };
  const secretsOf = (store: Record<string, string>, asked: string[] = []) => ({
    get: async (key: string) => {
      asked.push(key);
      return store[key];
    },
  });

  test('remote workspace: the password is read from secrets under a key naming that workspace root and injected', async () => {
    const dir = checkout(remoteMeta);
    const asked: string[] = [];
    const key = secretKey(detectStorageProfile(dir).root);
    const env = await workspaceEnv(dir, secretsOf({ [key]: 'pw' }, asked))();
    assert.deepStrictEqual(env, { BEADS_DOLT_PASSWORD: 'pw', BEADS_DOLT_SERVER_TLS: 'true' });
    assert.deepStrictEqual(asked, [key]);
  });

  test('two workspaces get distinct keys, so one password never reaches the other', async () => {
    const a = checkout(remoteMeta);
    const b = checkout(remoteMeta);
    assert.notStrictEqual(secretKey(detectStorageProfile(a).root), secretKey(detectStorageProfile(b).root));
    const store = { [secretKey(detectStorageProfile(a).root)]: 'pw-a' };
    assert.ok(!('BEADS_DOLT_PASSWORD' in (await workspaceEnv(b, secretsOf(store))())));
  });

  test('embedded workspace: empty env and secrets are never consulted', async () => {
    const asked: string[] = [];
    const env = await workspaceEnv(checkout({ ...base, dolt_mode: 'embedded' }), secretsOf({}, asked))();
    assert.deepStrictEqual(env, {});
    assert.deepStrictEqual(asked, []);
  });
});

suite('storage profile: ensureReady', () => {
  const shared: StorageProfile = { mode: 'local-service', root: '/r', database: 'd', projectId: 'p', service: { topology: 'shared' } };
  const perRepo: StorageProfile = { mode: 'local-service', root: '/r', database: 'd', projectId: 'p', service: { topology: 'per-repo' } };
  const embedded: StorageProfile = { mode: 'embedded', root: '/r', database: 'd', projectId: 'p' };
  const remote: StorageProfile = { mode: 'remote-service', root: '/r', database: 'd', projectId: 'p', service: { topology: 'external', host: 'h' } };

  function runnerReturning(statusStdout: string | Error) {
    const calls: string[][] = [];
    const run = async (args: string[], cwd: string) => {
      calls.push(args);
      if (args[0] === 'dolt' && args[1] === 'status' && statusStdout instanceof Error) {
        throw statusStdout;
      }
      return { stdout: args[0] === 'dolt' && args[1] === 'status' ? (statusStdout as string) : '' };
    };
    return { run, calls };
  }

  test('embedded, per-repo and remote: never probed or started', async () => {
    for (const p of [embedded, perRepo, remote]) {
      const { run, calls } = runnerReturning('Dolt server: not running');
      await ensureReady(p, run);
      assert.deepStrictEqual(calls, []);
    }
  });

  test('shared, already running: status checked, start not called', async () => {
    const { run, calls } = runnerReturning('Dolt server: running (PID 1, port 3308)');
    await ensureReady(shared, run);
    assert.deepStrictEqual(calls, [['dolt', 'status']]);
  });

  test('shared, down: status says not running, so dolt start is run in the profile root', async () => {
    const { run, calls } = runnerReturning('Dolt server: not running');
    await ensureReady(shared, run);
    assert.deepStrictEqual(calls, [['dolt', 'status'], ['dolt', 'start']]);
  });

  test('shared, status itself fails (server unreachable): treated as down, dolt start still runs', async () => {
    const { run, calls } = runnerReturning(new Error('Dolt server unreachable at 127.0.0.1:3308'));
    await ensureReady(shared, run);
    assert.deepStrictEqual(calls, [['dolt', 'status'], ['dolt', 'start']]);
  });
});

suite('storage profile: storing the Dolt password', () => {
  const remoteMeta = { ...base, dolt_mode: 'server', dolt_server_host: 'db.example.com' };
  const memory = () => {
    const store: Record<string, string> = {};
    return { store, secrets: { store: async (k: string, v: string) => void (store[k] = v), delete: async (k: string) => void delete store[k] } };
  };

  test('stores under the key workspaceEnv reads, and the env then carries it', async () => {
    const dir = checkout(remoteMeta);
    const { store, secrets } = memory();
    await setDoltPassword(dir, secrets, 'pw');
    assert.deepStrictEqual(store, { [secretKey(detectStorageProfile(dir).root)]: 'pw' });
    assert.strictEqual((await workspaceEnv(dir, { get: async (k) => store[k] })()).BEADS_DOLT_PASSWORD, 'pw');
  });

  test('undefined clears the stored password', async () => {
    const dir = checkout(remoteMeta);
    const { store, secrets } = memory();
    await setDoltPassword(dir, secrets, 'pw');
    await setDoltPassword(dir, secrets, undefined);
    assert.deepStrictEqual(store, {});
  });
});

suite('storage profile: preflight (declared vs effective store)', () => {
  const embedded: StorageProfile = { mode: 'embedded', root: '/r', database: 'proj', projectId: 'p' };
  const perRepo: StorageProfile = { mode: 'local-service', root: '/r', database: 'proj', projectId: 'p', service: { topology: 'per-repo' } };
  const sharedP: StorageProfile = { mode: 'local-service', root: '/r', database: 'proj', projectId: 'p', service: { topology: 'shared' } };
  const show = (o: Record<string, unknown>) =>
    JSON.stringify({ backend: 'dolt', database: 'proj', embedded: false, shared_server: false, host: '127.0.0.1', port: 3308, connection_ok: true, ...o });
  const runs = (stdout: string) => async (args: string[]) => {
    assert.deepStrictEqual(args, ['dolt', 'show', '--json']);
    return { stdout };
  };
  const isKind = (kind: string) => (e: unknown) => e instanceof BackendError && e.kind === kind;

  test('agreeing stores: no finding', async () => {
    assert.strictEqual(await checkStore(embedded, runs(show({ embedded: true }))), undefined);
    assert.strictEqual(await checkStore(perRepo, runs(show({}))), undefined);
    assert.strictEqual(await checkStore(sharedP, runs(show({ shared_server: true }))), undefined);
  });

  test('declared embedded but bd serves a shared server (the 2026-10-06 incident): store-mismatch naming both', async () => {
    await assert.rejects(checkStore(embedded, runs(show({ shared_server: true }))), (e: unknown) => {
      assert.ok(e instanceof BackendError);
      assert.strictEqual(e.kind, 'store-mismatch');
      assert.match(e.message, /embedded/);
      assert.match(e.message, /shared Dolt server/);
      assert.match(e.message, /3308/);
      return true;
    });
  });

  test('declared per-repo but effective shared, declared shared but effective not, and a different database all mismatch', async () => {
    for (const [p, o] of [[perRepo, { shared_server: true }], [sharedP, {}], [perRepo, { database: 'other' }]] as const) {
      await assert.rejects(checkStore(p, runs(show(o))), isKind('store-mismatch'));
    }
  });

  test('unparseable output or a failed unclassified call does not block', async () => {
    assert.strictEqual(await checkStore(embedded, runs('not json')), undefined);
    assert.strictEqual(
      await checkStore(embedded, async () => {
        throw new Error('boom');
      }),
      undefined,
    );
  });

  test('a failure that classifies (engine too old, pending migrations) surfaces as its own kind', async () => {
    const failing = (msg: string) => async () => {
      throw new Error(msg);
    };
    await assert.rejects(checkStore(perRepo, failing('Error 1105: table has unknown fields')), isKind('engine-too-old'));
    await assert.rejects(checkStore(perRepo, failing('13 pending migrations; run bd migrate schema')), isKind('migration-pending'));
  });

  test('bd failing "database not found" names the recovery, not just the failure (bw-tcdq)', async () => {
    await assert.rejects(
      checkStore(perRepo, async () => {
        throw new Error('database "proj" not found on Dolt server at 127.0.0.1:3308');
      }),
      (e: unknown) => e instanceof BackendError && e.kind === 'database-not-found' && e.message.includes('bd bootstrap --yes') && e.message.includes('not found on Dolt server'),
    );
  });

  test('classifyBdFailure maps the two new kinds', () => {
    assert.strictEqual(classifyBdFailure('failed to open database: schema skew check: ... table has unknown fields'), 'engine-too-old');
    assert.strictEqual(classifyBdFailure('13 pending migrations; run bd migrate schema'), 'migration-pending');
  });
});

suite('storage profile: a missing database (bw-tcdq)', () => {
  const show = (o: Record<string, unknown> = {}) => JSON.stringify({ backend: 'dolt', database: 'proj', embedded: true, ...o });
  /** A runner answering `dolt show` and `count`, recording what it was asked. */
  const runner = (count: number, showOut = show()) => {
    const calls: string[] = [];
    const run = async (args: string[]) => {
      calls.push(args.join(' '));
      return { stdout: args[0] === 'count' ? JSON.stringify({ count }) : showOut };
    };
    return { run, calls };
  };
  const withExport = (dir: string, rows: number) =>
    fs.writeFileSync(path.join(dir, '.beads', 'issues.jsonl'), Array.from({ length: rows }, (_, i) => JSON.stringify({ id: `p-${i}` })).join('\n') + '\n');
  const isMissing = (pattern: RegExp) => (e: unknown) => e instanceof BackendError && e.kind === 'database-not-found' && pattern.test(e.message) && /bd bootstrap --dry-run/.test(e.message) && /bd import/.test(e.message);

  test('databaseDir: embedded, per-repo and shared layouts; remote and no-.beads have nothing to check', () => {
    const dir = checkout({ ...base, dolt_mode: 'embedded' });
    assert.strictEqual(databaseDir(detectStorageProfile(dir)), path.join(dir, '.beads', 'embeddeddolt', 'proj'));
    const perRepoDir = checkout({ ...base, dolt_mode: 'server' });
    assert.strictEqual(databaseDir(detectStorageProfile(perRepoDir)), path.join(perRepoDir, '.beads', 'dolt', 'proj'));
    const sharedDir = checkout({ ...base, dolt_mode: 'server' }, 'dolt.shared-server: true\n');
    assert.strictEqual(databaseDir(detectStorageProfile(sharedDir), '/home/u'), path.join('/home/u', '.beads', 'shared-server', 'dolt', 'proj'));
    assert.strictEqual(databaseDir(detectStorageProfile(checkout({ ...base, dolt_mode: 'server', dolt_server_host: 'h' }))), undefined);
    assert.strictEqual(databaseDir({ mode: 'embedded', root: path.join(os.tmpdir(), 'bw-no-such-root'), database: 'proj' }), undefined);
  });

  test('the database directory is gone: database-not-found with the recovery command, before any bd call', async () => {
    const dir = checkout({ ...base, dolt_mode: 'server' });
    const { run, calls } = runner(5);
    await assert.rejects(checkStore(detectStorageProfile(dir), run), isMissing(/"proj" is missing \(.*does not exist\)/));
    assert.deepStrictEqual(calls, [], 'no bd call: embedded bd would re-create the database empty');
  });

  test('present but empty while the export still holds rows (embedded bd re-created it): database-not-found', async () => {
    const dir = checkout({ ...base, dolt_mode: 'embedded' });
    fs.mkdirSync(path.join(dir, '.beads', 'embeddeddolt', 'proj'), { recursive: true });
    withExport(dir, 3);
    await assert.rejects(checkStore(detectStorageProfile(dir), runner(0).run), isMissing(/empty \(0 issues\) while \.beads\/issues\.jsonl still holds 3 rows/));
  });

  test('a healthy store, a genuinely new empty one (no export) and an unreadable count all pass', async () => {
    const dir = checkout({ ...base, dolt_mode: 'embedded' });
    fs.mkdirSync(path.join(dir, '.beads', 'embeddeddolt', 'proj'), { recursive: true });
    assert.strictEqual(await checkStore(detectStorageProfile(dir), runner(0).run), undefined, 'empty and no export: a new project');
    withExport(dir, 3);
    assert.strictEqual(await checkStore(detectStorageProfile(dir), runner(3).run), undefined);
    const failingCount = async (args: string[]) => {
      if (args[0] === 'count') {
        throw new Error('boom');
      }
      return { stdout: show() };
    };
    assert.strictEqual(await checkStore(detectStorageProfile(dir), failingCount), undefined);
  });

  test('messageFor a database-not-found read failure names the recovery (cockpit status line)', () => {
    const m = messageFor(new BackendError('database-not-found', 'database "proj" not found on Dolt server at 127.0.0.1:3308'));
    assert.match(m, /does not have this project's database/);
    assert.match(m, /bd bootstrap --yes/);
    assert.match(m, /not found on Dolt server/);
    const own = new BackendError('database-not-found', `x ${STORE_RECOVERY}`);
    assert.strictEqual(messageFor(own), own.message, 'a message that already carries the recovery is not repeated');
  });
});
