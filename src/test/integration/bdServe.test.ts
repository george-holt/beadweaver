import * as assert from 'assert';
import * as path from 'path';
import { BdBackend, BdRunner, execBd } from '../../backend/bdBackend';
import { bdAvailable } from '../fakes/realBd';
import { BdServeSupervisor, cliActor, ServeProcess, serveRunner, spawnServe } from '../../backend/bdServe';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createDemoWorkspace, freePort } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo-workspace.js')) as {
  createDemoWorkspace: (o: { scenario?: string; store?: string; watch?: boolean }) => { path: string; cleanup: () => void };
  freePort: () => Promise<number>;
};

const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

/**
 * `bd serve` against a REAL server-mode store (bw-bjfw): every routed call returns what the per-call CLI returns on the
 * same store, a write made through serve reads back through the CLI, and killing serve mid-session leaves calls working.
 * serve refuses an embedded store, so this builds the same per-project Dolt server the real repo runs in.
 */
suite('bd serve against a real server-mode store (bw-bjfw)', function () {
  this.timeout(300000);
  let ws: { path: string; cleanup: () => void } | undefined;
  let sup: BdServeSupervisor;
  let spawned: ServeProcess | undefined;
  let viaCli: BdBackend;
  let viaServe: BdBackend;
  const cliCalls: string[] = [];
  let id = '';
  let other = '';

  suiteSetup(async function () {
    if (!bdAvailable()) {
      console.log('SKIPPED: bd is not installed, so the real bd serve test cannot run');
      this.skip();
    }
    ws =createDemoWorkspace({ scenario: 'basic', store: 'server', watch: false });
    const port = await freePort();
    const env = async () => ENV;
    sup = new BdServeSupervisor(ws.path, {
      port,
      env,
      spawner: (p, cwd, e) => (spawned = spawnServe(p, cwd, e)),
      probeAttempts: 120,
      probeIntervalMs: 250,
      restartCooldownMs: 1e9,
    });
    await sup.start();
    assert.strictEqual(sup.up, true, 'bd serve came up and answered the readiness probe');
    const counted: BdRunner = (args, cwd, stdin, e) => {
      cliCalls.push(args.slice(0, 2).join(' '));
      return execBd(args, cwd, stdin, e);
    };
    viaCli = new BdBackend(ws.path, execBd, env);
    viaServe = new BdBackend(ws.path, serveRunner(sup, counted, () => true, cliActor(ws.path)), env);
    id = (await viaCli.create({ title: 'served', priority: 2, issueType: 'task', labels: ['alpha'] })).id;
    other = (await viaCli.create({ title: 'other', priority: 2, issueType: 'task' })).id;
    await viaCli.addDependency(id, other, 'blocks');
    await viaCli.setMetadata(id, 'note', 'first');
    await viaCli.addComment(id, 'a comment\nwith two lines');
  });

  suiteTeardown(() => {
    sup?.stop();
    ws?.cleanup();
  });

  setup(() => (cliCalls.length = 0));

  test('list --all through serve equals the CLI result, closed beads included, with no CLI call', async () => {
    const cli = await viaCli.list();
    cliCalls.length = 0;
    const served = await viaServe.list();
    assert.ok(cli.length >= 4);
    assert.deepStrictEqual(
      [...served].sort((a, b) => a.id.localeCompare(b.id)),
      [...cli].sort((a, b) => a.id.localeCompare(b.id)),
    );
    assert.deepStrictEqual(cliCalls, []);
  });

  test('ready through serve equals the CLI result', async () => {
    const cli = await viaCli.ready();
    cliCalls.length = 0;
    const served = await viaServe.ready();
    assert.deepStrictEqual(
      [...served].sort((a, b) => a.id.localeCompare(b.id)),
      [...cli].sort((a, b) => a.id.localeCompare(b.id)),
    );
    assert.deepStrictEqual(cliCalls, []);
  });

  test('show through serve equals the CLI result for a bead with a label, a dependency, metadata and a comment', async () => {
    const cli = await viaCli.show(id);
    cliCalls.length = 0;
    const served = await viaServe.show(id);
    assert.deepStrictEqual(served, cli);
    assert.deepStrictEqual(cliCalls, []);
  });

  test('comments add through serve is read back by the CLI, and comment reads stay on the CLI', async () => {
    await viaServe.addComment(id, 'via serve\nsecond line');
    assert.deepStrictEqual(cliCalls, [], 'the write did not spawn bd');
    const read = await viaServe.comments(id);
    assert.deepStrictEqual(cliCalls, ['comments ' + id], 'the read is the CLI');
    assert.strictEqual(read[read.length - 1].text, 'via serve\nsecond line');
    assert.deepStrictEqual(read, await viaCli.comments(id));
  });

  test('update and set-metadata through serve are read back by the CLI, with the same effect as the CLI write', async () => {
    await viaServe.setMetadata(id, 'note', 'second');
    await viaServe.update(id, { addLabels: ['dispatch-running'], removeLabels: ['alpha'], status: 'in_progress', metadata: { batch: 'x', other: 'y' } });
    assert.deepStrictEqual(cliCalls, [], 'neither write spawned bd');
    const cli = await viaCli.show(id);
    assert.strictEqual(cli.metadata?.note, 'second');
    assert.strictEqual(cli.metadata?.batch, 'x');
    assert.strictEqual(cli.metadata?.other, 'y');
    assert.deepStrictEqual([...(cli.labels ?? [])].sort(), ['dispatch-running']);
    assert.strictEqual(cli.status, 'in_progress');
    assert.deepStrictEqual(await viaServe.show(id), cli);
    // The CLI makes the same change to the sibling bead; the two end states agree field for field.
    await viaCli.setMetadata(other, 'note', 'second');
    await viaCli.update(other, { addLabels: ['dispatch-running'], status: 'in_progress', metadata: { batch: 'x', other: 'y' } });
    const strip = (i: Awaited<ReturnType<BdBackend['show']>>) => ({ status: i.status, labels: i.labels, metadata: i.metadata });
    assert.deepStrictEqual(strip(await viaCli.show(other)), strip(cli));
  });

  test('a string that looks like a number stays a string through serve, as through the CLI', async () => {
    await viaServe.setMetadata(id, 'n', '12');
    assert.strictEqual((await viaCli.show(id)).metadata?.n, '12');
  });

  test('a multi-id update, create and an unknown id are the CLI own: serve is not asked', async () => {
    await viaServe.updateMany([id, other], { addLabels: ['multi'] });
    assert.deepStrictEqual(cliCalls, ['update ' + id]);
    cliCalls.length = 0;
    await assert.rejects(viaServe.setMetadata('zz-nope', 'k', 'v'));
    assert.deepStrictEqual(cliCalls, ['update zz-nope'], 'serve said 404, the CLI gave the error');
  });

  test('serve killed mid-session: the next calls still succeed through the CLI and match', async () => {
    const before = await viaServe.list();
    spawned?.kill();
    await new Promise((r) => setTimeout(r, 1500));
    cliCalls.length = 0;
    const after = await viaServe.list();
    assert.deepStrictEqual(
      [...after].sort((a, b) => a.id.localeCompare(b.id)),
      [...before].sort((a, b) => a.id.localeCompare(b.id)),
    );
    assert.deepStrictEqual(cliCalls, ['list --all'], 'the CLI answered');
    await viaServe.setMetadata(id, 'after_kill', 'ok');
    assert.strictEqual((await viaCli.show(id)).metadata?.after_kill, 'ok');
    assert.strictEqual(sup.up, false);
  });
});
