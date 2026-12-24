import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, BdRunner } from '../../../backend/bdBackend';
import { BD_TIMEOUT_CODE, coalesceRead, invalidateReads, isReadCall } from '../../../backend/bdProcess';
import { BdServeSupervisor, ServeHttp, serveRunner } from '../../../backend/bdServe';
import { BackendError } from '../../../backend/types';

// The real-process tests (a hung fake bd, its tree, deactivate) are src/test/integration/bdProcessReal.test.ts:
// unit tests may not start processes.
suite('bd process control (bw-myye)', () => {
  test('BdBackend maps the timeout to BackendError kind timeout', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hungroot-'));
    fs.mkdirSync(path.join(root, '.beads'));
    const backend = new BdBackend(root, async () => {
      throw Object.assign(new Error('bd list produced no result within 1s and was stopped'), { code: BD_TIMEOUT_CODE, stderr: '' });
    });
    await assert.rejects(backend.list(), (err) => err instanceof BackendError && err.kind === 'timeout');
  });

  test('only reads are shared; a write always runs', () => {
    assert.ok(isReadCall(['list', '--json']));
    assert.ok(isReadCall(['dep', 'list', 'x', '--json']));
    assert.ok(isReadCall(['comments', 'x', '--json']));
    assert.ok(!isReadCall(['update', 'x', '--claim']));
    assert.ok(!isReadCall(['list'], 'stdin text'));
    assert.ok(!isReadCall(['comments', 'add', 'x', '-f', '-', '--json']));
    assert.ok(isReadCall(['export']));
    assert.ok(!isReadCall(['export', '-o', 'out.jsonl']));
  });

  test('identical reads in flight share one call; writes and different reads do not; a settled read starts fresh', async () => {
    let started = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const run = () => {
      started++;
      return gate.then(() => ({ stdout: '[]' }));
    };
    const reads = Array.from({ length: 50 }, () => coalesceRead(['list', '--json'], 'c', undefined, undefined, run));
    assert.strictEqual(started, 1);
    coalesceRead(['list', '--all', '--json'], 'c', undefined, undefined, run);
    coalesceRead(['update', 'x', '--claim'], 'c', undefined, undefined, run);
    coalesceRead(['update', 'x', '--claim'], 'c', undefined, undefined, run);
    assert.strictEqual(started, 4);
    release();
    await Promise.all(reads);
    await coalesceRead(['list', '--json'], 'c', undefined, undefined, run);
    assert.strictEqual(started, 5);
  });

  test('a read in flight when a write settles is not handed to a later reader (a write is read back fresh)', async () => {
    invalidateReads();
    let reads = 0;
    let releaseOld!: () => void;
    const oldGate = new Promise<void>((r) => (releaseOld = r));
    const read = () => coalesceRead(['show', 'x', '--json'], 'c', undefined, undefined, () => (++reads === 1 ? oldGate.then(() => ({ stdout: 'before' })) : Promise.resolve({ stdout: 'after' })));
    const poller = read(); // began before the write
    await coalesceRead(['update', 'x', '--status', 'closed', '--json'], 'c', undefined, undefined, async () => ({ stdout: '[]' }));
    const readBack = await read();
    assert.strictEqual(readBack.stdout, 'after');
    assert.strictEqual(reads, 2);
    releaseOld();
    assert.strictEqual((await poller).stdout, 'before'); // whoever held the older read still gets its answer
  });

  test('a write carried by bd serve drops the shared CLI reads too', async () => {
    invalidateReads();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-serveroot-'));
    const beads = path.join(root, '.beads');
    fs.mkdirSync(beads);
    const http: ServeHttp = async (method, _port, urlPath) => {
      if (urlPath.endsWith('/context')) {
        return { status: 200, body: JSON.stringify({ beads_dir: beads }) };
      }
      return { status: 200, body: method === 'PATCH' ? JSON.stringify({ issue: { id: 'x' } }) : JSON.stringify({ items: [], has_more: false }) };
    };
    const sup = new BdServeSupervisor(root, { port: 1, http, spawner: () => ({ kill: () => undefined, onExit: () => undefined }) });
    await sup.start();
    assert.ok(sup.up);
    let cliReads = 0;
    let releaseOld!: () => void;
    const oldGate = new Promise<void>((r) => (releaseOld = r));
    // The CLI runner as execBd shapes it: shared reads over a fake process.
    const cli: BdRunner = (args, cwd, stdin, env) =>
      coalesceRead(args, cwd, stdin, env, () => (++cliReads === 1 ? oldGate.then(() => ({ stdout: '["before"]' })) : Promise.resolve({ stdout: '["after"]' })));
    const run = serveRunner(sup, cli, () => true, async () => 'tester');
    const poller = run(['comments', 'x', '--json'], root); // serve has no comments read: the CLI carries it
    await run(['update', 'x', '--status', 'closed', '--json'], root); // serve carries this write
    const after = await run(['comments', 'x', '--json'], root);
    assert.strictEqual(after.stdout, '["after"]');
    releaseOld();
    await poller;
    sup.stop();
  });
});
