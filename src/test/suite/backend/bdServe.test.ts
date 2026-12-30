import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BdRunner } from '../../../backend/bdBackend';
import { BdServeSupervisor, netstatListener, READY_PATH,ServeHttp, ServeProcess, ServeUnavailable, serveRunner } from '../../../backend/bdServe';

/** A fake serve: a table of `METHOD path` -> response, a log of requests, and a switch that makes it unreachable. */
function fakeServe(root: string) {
  const seen: string[] = [];
  const bodies: string[] = [];
  const routes = new Map<string, { status: number; body: string }>();
  const state = { down: false, beadsDir: path.join(root, '.beads') };
  const http: ServeHttp = async (method, _port, p, body) => {
    seen.push(`${method} ${p}`);
    if (body !== undefined) {
      bodies.push(body);
    }
    if (state.down) {
      throw new ServeUnavailable('connect ECONNREFUSED', false);
    }
    if (p === READY_PATH) {
      return { status: 200, body: '{"has_more":false,"items":[]}' };
    }
    if (p === '/v0/beads/context') {
      return { status: 200, body: JSON.stringify({ beads_dir: state.beadsDir }) };
    }
    return routes.get(`${method} ${p}`) ?? { status: 404, body: '{}' };
  };
  const proc = { killed: 0, exit: [] as Array<() => void> };
  const process_: ServeProcess = { kill: () => void proc.killed++, onExit: (cb) => void proc.exit.push(cb) };
  return { http, seen, bodies, routes, state, proc, spawner: () => process_ };
}

suite('bd serve supervisor and router (bw-bjfw)', () => {
  let root = '';
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-serve-'));
    fs.mkdirSync(path.join(root, '.beads'));
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  const cliCalls: string[][] = [];
  const cli: BdRunner = async (args) => {
    cliCalls.push(args);
    return { stdout: '["cli"]' };
  };
  setup(() => (cliCalls.length = 0));

  async function upSupervisor() {
    const fake = fakeServe(root);
    // The probe finds nothing at first (state.down), so start() spawns; flip it up as the spawner runs.
    fake.state.down = true;
    const spawner = () => {
      fake.state.down = false;
      return fake.spawner();
    };
    const sup = new BdServeSupervisor(root, { port: 47999, http: fake.http, spawner, probeAttempts: 3, probeIntervalMs: 1, restartCooldownMs: 1e9 });
    await sup.start();
    return { sup, fake };
  }

  test('starts serve on activation, probes readiness with GET /v0/beads/ready?limit=1, stops it on dispose', async () => {
    const { sup, fake } = await upSupervisor();
    assert.strictEqual(sup.up, true);
    assert.ok(fake.seen.includes('GET /v0/beads/ready?limit=1'), fake.seen.join(', '));
    sup.stop();
    assert.strictEqual(sup.up, false);
    assert.strictEqual(fake.proc.killed, 1);
  });

  test('a port held by another workspace is not used and its owner is not killed', async () => {
    const fake = fakeServe(root);
    fake.state.beadsDir = path.join(os.tmpdir(), 'someone-else', '.beads');
    const sup = new BdServeSupervisor(root, { port: 47999, http: fake.http, spawner: fake.spawner, probeAttempts: 2, probeIntervalMs: 1 });
    await sup.start();
    assert.strictEqual(sup.up, false);
    sup.stop();
  });

  test('an already-serving workspace on the port is adopted, not respawned, and stop leaves it running', async () => {
    const fake = fakeServe(root);
    let spawned = 0;
    const sup = new BdServeSupervisor(root, { port: 47999, http: fake.http, spawner: () => (spawned++, fake.spawner()) });
    await sup.start();
    assert.strictEqual(sup.up, true);
    assert.strictEqual(spawned, 0);
    sup.stop();
    assert.strictEqual(fake.proc.killed, 0);
  });

  test('serve killed mid-session: the next calls still succeed through the CLI', async () => {
    const { sup, fake } = await upSupervisor();
    fake.routes.set('GET /v0/beads/issues/bw-1', { status: 200, body: '{"id":"bw-1"}' });
    const run = serveRunner(sup, cli, () => true, async () => 'a');
    assert.deepStrictEqual(JSON.parse((await run(['show', 'bw-1', '--json'], root)).stdout), [{ id: 'bw-1' }], 'served while up');
    assert.strictEqual(cliCalls.length, 0);
    fake.state.down = true; // the process died
    assert.deepStrictEqual(JSON.parse((await run(['show', 'bw-1', '--json'], root)).stdout), ['cli'], 'the failing call falls back');
    assert.strictEqual(sup.up, false);
    assert.deepStrictEqual(JSON.parse((await run(['ready', '--json', '--exclude-type=epic', '--limit', '0'], root)).stdout), ['cli'], 'later calls skip serve');
    assert.strictEqual(cliCalls.length, 2);
    sup.stop();
  });

  test('the setting off, or a call for another directory, never touches serve', async () => {
    const { sup, fake } = await upSupervisor();
    const before = fake.seen.length;
    await serveRunner(sup, cli, () => false, async () => 'a')(['show', 'bw-1', '--json'], root);
    await serveRunner(sup, cli, () => true, async () => 'a')(['show', 'bw-1', '--json'], path.join(root, 'elsewhere'));
    assert.strictEqual(fake.seen.length, before);
    assert.strictEqual(cliCalls.length, 2);
    sup.stop();
  });

  test('calls serve cannot carry stay on the CLI: comment reads, create --graph, multi-id update, unknown update flags', async () => {
    const { sup, fake } = await upSupervisor();
    const before = fake.seen.length;
    const run = serveRunner(sup, cli, () => true, async () => 'a');
    for (const args of [
      ['comments', 'bw-1', '--json'],
      ['create', '--graph', 'x.json', '--json'],
      ['update', 'bw-1', 'bw-2', '--status', 'open', '--json'],
      ['update', 'bw-1', '--priority', '1', '--json'],
      ['dep', 'list', 'bw-1', '--json'],
    ]) {
      await run(args, root);
    }
    assert.strictEqual(fake.seen.length, before, 'no serve request');
    assert.strictEqual(cliCalls.length, 5);
    sup.stop();
  });

  test('list --all asks for status=all and follows next_cursor while has_more', async () => {
    const { sup, fake } = await upSupervisor();
    fake.routes.set('GET /v0/beads/issues?status=all&limit=1000', { status: 200, body: '{"has_more":true,"items":[{"id":"a"}],"next_cursor":"c1"}' });
    fake.routes.set('GET /v0/beads/issues?status=all&limit=1000&cursor=c1', { status: 200, body: '{"has_more":false,"items":[{"id":"b"}]}' });
    const out = await serveRunner(sup, cli, () => true, async () => 'a')(['list', '--all', '--json'], root);
    assert.deepStrictEqual(JSON.parse(out.stdout), [{ id: 'a' }, { id: 'b' }]);
    assert.strictEqual(cliCalls.length, 0);
    sup.stop();
  });

  test('ready drops epics client-side, and a truncated page goes to the CLI', async () => {
    const { sup, fake } = await upSupervisor();
    const run = serveRunner(sup, cli, () => true, async () => 'a');
    const ready = ['ready', '--json', '--exclude-type=epic', '--limit', '0'];
    fake.routes.set('GET /v0/beads/ready?limit=5000', { status: 200, body: '{"has_more":false,"items":[{"id":"t","issue_type":"task"},{"id":"e","issue_type":"epic"}]}' });
    assert.deepStrictEqual(JSON.parse((await run(ready, root)).stdout), [{ id: 't', issue_type: 'task' }]);
    fake.routes.set('GET /v0/beads/ready?limit=5000', { status: 200, body: '{"has_more":true,"items":[]}' });
    assert.deepStrictEqual(JSON.parse((await run(ready, root)).stdout), ['cli']);
    sup.stop();
  });

  test('update and comments add become one PATCH / POST carrying the CLI arguments; the reply is shaped like the CLI echo', async () => {
    const { sup, fake } = await upSupervisor();
    fake.routes.set('PATCH /v0/beads/issues/bw-1', { status: 200, body: '{"changed":true,"issue":{"id":"bw-1","status":"in_progress"}}' });
    fake.routes.set('POST /v0/beads/issues/bw-1/comments', { status: 200, body: '{"id":"c","text":"hi"}' });
    const run = serveRunner(sup, cli, () => true, async () => 'actor-x');
    const upd = await run(['update', 'bw-1', '--add-label', 'dispatch-running', '--remove-label', 'dispatch-ready', '--status', 'in_progress', '--set-metadata', 'k=v', '--json'], root);
    assert.deepStrictEqual(JSON.parse(upd.stdout), [{ id: 'bw-1', status: 'in_progress' }]);
    assert.deepStrictEqual(JSON.parse(fake.bodies[0]), {
      actor: 'actor-x',
      patch: { status: 'in_progress', add_labels: ['dispatch-running'], remove_labels: ['dispatch-ready'], metadata: { set: { k: 'v' } } },
    });
    const file = path.join(root, 'm.json');
    fs.writeFileSync(file, '{"a":"1"}');
    await run(['update', 'bw-1', '--metadata', `@${file}`, '--json'], root);
    assert.deepStrictEqual(JSON.parse(fake.bodies[1]).patch, { metadata: { merge: { a: '1' } } });
    const c = await run(['comments', 'add', 'bw-1', '-f', '-', '--json'], root, 'multi\nline');
    assert.deepStrictEqual(JSON.parse(c.stdout), { id: 'c', text: 'hi' });
    assert.deepStrictEqual(JSON.parse(fake.bodies[2]), { author: 'actor-x', text: 'multi\nline' });
    assert.strictEqual(cliCalls.length, 0);
    sup.stop();
  });

  /**
   * bw-rzdq: a serve that answers but cannot reach its database (the Dolt server restarted on another port), with its
   * db-proxy. Stopping the serve's process is what frees the port; only a fresh spawn answers again.
   */
  function staleServe(opts: { readable?: boolean; proxyListens?: boolean; stale?: boolean; cooldownMs?: number } = {}) {
    const fake = fakeServe(root);
    const state = { stale: opts.stale ?? true, spawned: 0, now: 0 };
    const killed: number[] = [];
    const listeners = new Map<number, number>([[47999, 100]]);
    if (opts.proxyListens ?? true) {
      listeners.set(5000, 200);
    }
    fs.mkdirSync(path.join(root, '.beads', 'dolt'));
    fs.writeFileSync(path.join(root, '.beads', 'dolt', 'proxy.pid'), JSON.stringify({ pid: 200, port: 5000, kind: 'db-proxy' }));
    const http: ServeHttp = async (method, port, p, body, ms) => {
      if (!listeners.has(47999)) {
        throw new ServeUnavailable('connect ECONNREFUSED', false);
      }
      if (state.stale && p !== '/v0/beads/context') {
        fake.seen.push(`${method} ${p}`);
        return { status: 503, body: '{"code":"db_unavailable"}' };
      }
      return fake.http(method, port, p, body, ms);
    };
    const sup = new BdServeSupervisor(root, {
      port: 47999,
      http,
      spawner: () => {
        state.spawned++;
        state.stale = false;
        listeners.set(47999, 101);
        return fake.spawner();
      },
      storeReadable: async () => opts.readable ?? true,
      processes: {
        listenerPid: async (port) => listeners.get(port),
        kill: async (pid) => {
          killed.push(pid);
          for (const [port, owner] of listeners) {
            if (owner === pid) {
              listeners.delete(port);
            }
          }
        },
      },
      probeAttempts: 3,
      probeIntervalMs: 1,
      restartCooldownMs: opts.cooldownMs ?? 1000,
      now: () => state.now,
    });
    return { sup, fake, state, killed, listeners };
  }

  test('bw-rzdq: a serve that cannot reach its database while bd can is stopped with its proxy and replaced', async () => {
    const { sup, state, killed } = staleServe();
    await sup.start();
    assert.deepStrictEqual(killed, [200, 100]);
    assert.strictEqual(state.spawned, 1);
    assert.strictEqual(sup.up, true);
  });

  test('bw-rzdq: when bd cannot read the store either, nothing is stopped', async () => {
    const { sup, state, killed } = staleServe({ readable: false });
    await sup.start();
    assert.deepStrictEqual(killed, []);
    assert.strictEqual(state.spawned, 0);
    assert.strictEqual(sup.up, false);
  });

  test('bw-rzdq: a proxy record whose process does not listen on its port is left alone', async () => {
    const { sup, killed } = staleServe({ proxyListens: false });
    await sup.start();
    assert.deepStrictEqual(killed, [100]);
    assert.strictEqual(sup.up, true);
  });

  test('bw-rzdq: a serve that goes stale while up answers 503 once, the CLI takes that call, and the serve is replaced', async () => {
    const { sup, fake, state, killed } = staleServe({ stale: false });
    await sup.start();
    assert.strictEqual(sup.up, true);
    state.stale = true;
    state.now = 5000;
    fake.routes.set('GET /v0/beads/issues/bw-1', { status: 200, body: '{"id":"bw-1"}' });
    const run = serveRunner(sup, cli, () => true, async () => 'a');
    assert.deepStrictEqual(JSON.parse((await run(['show', 'bw-1', '--json'], root)).stdout), ['cli']);
    assert.strictEqual(sup.up, false, 'no later call goes to the stale serve');
    await sup.start();
    assert.deepStrictEqual(killed, [200, 100]);
    assert.strictEqual(sup.up, true);
  });

  test('bw-rzdq: a serve that could not come up is not spawned again by every later call within the cooldown', async () => {
    let spawned = 0;
    let now = 0;
    const fake = fakeServe(root);
    fake.state.down = true;
    const sup = new BdServeSupervisor(root, { port: 47999, http: fake.http, spawner: () => (spawned++, fake.spawner()), probeAttempts: 1, probeIntervalMs: 1, restartCooldownMs: 1000, now: () => now });
    await sup.start();
    await sup.start();
    await sup.start();
    assert.strictEqual(spawned, 1);
    now = 1000;
    await sup.start();
    assert.strictEqual(spawned, 2);
    sup.stop();
  });

  test('bw-rzdq: a leftover proxy that keeps a fresh serve from starting is stopped and serve started once more', async () => {
    const fake = fakeServe(root);
    fake.state.down = true;
    const killed: number[] = [];
    let spawned = 0;
    fs.mkdirSync(path.join(root, '.beads', 'dolt'));
    fs.writeFileSync(path.join(root, '.beads', 'dolt', 'proxy.pid'), JSON.stringify({ pid: 200, port: 5000, kind: 'db-proxy' }));
    const sup = new BdServeSupervisor(root, {
      port: 47999,
      http: fake.http,
      // The first spawn exits at once ("proxy ... fronts upstream"); once the proxy is gone the second one serves.
      spawner: () => {
        const first = ++spawned === 1;
        fake.state.down = first;
        return { kill: () => undefined, onExit: (cb) => void (first && cb()) };
      },
      storeReadable: async () => true,
      processes: { listenerPid: async (port) => (port === 5000 && killed.length === 0 ? 200 : undefined), kill: async (pid) => void killed.push(pid) },
      probeAttempts: 3,
      probeIntervalMs: 1,
    });
    await sup.start();
    assert.deepStrictEqual(killed, [200]);
    assert.strictEqual(spawned, 2);
    assert.strictEqual(sup.up, true);
    sup.stop();
  });

  test('bw-rzdq: a spawn that loses the port to another window adopts that serve and stops nothing', async () => {
    const fake = fakeServe(root);
    let spawned = 0;
    let probes = 0;
    const killed: number[] = [];
    // Nothing answers until well after our own spawn has exited: the other window's serve is still starting.
    const http: ServeHttp = async (method, port, p, body, ms) => {
      fake.state.down = spawned === 0 || ++probes < 3;
      return fake.http(method, port, p, body, ms);
    };
    const sup = new BdServeSupervisor(root, {
      port: 47999,
      http,
      spawner: () => (spawned++, { kill: () => undefined, onExit: (cb) => cb() }),
      storeReadable: async () => true,
      processes: { listenerPid: async () => undefined, kill: async (pid) => void killed.push(pid) },
      probeAttempts: 5,
      probeIntervalMs: 1,
    });
    await sup.start();
    assert.strictEqual(sup.up, true);
    assert.strictEqual(spawned, 1);
    assert.deepStrictEqual(killed, []);
    sup.stop();
  });

  test('bw-rzdq: the listener of a port is read from netstat by its foreign address, whatever language the state is in', () => {
    const out = [
      '  Proto  Local Address          Foreign Address        State           PID',
      '  TCP    127.0.0.1:47841        127.0.0.1:50000        HERGESTELLT     11',
      '  TCP    127.0.0.1:478410       0.0.0.0:0              ABHÖREN         12',
      '  TCP    127.0.0.1:47841        0.0.0.0:0              ABHÖREN         57196',
    ].join('\r\n');
    assert.strictEqual(netstatListener(out, 47841), 57196);
    assert.strictEqual(netstatListener(out, 4784), undefined);
  });

  test('a serve error status leaves the error to the CLI; a write that may have been delivered is not repeated', async () => {
    const { sup, fake } = await upSupervisor();
    fake.routes.set('PATCH /v0/beads/issues/bw-1', { status: 404, body: '{}' });
    const run = serveRunner(sup, cli, () => true, async () => 'a');
    await run(['update', 'bw-1', '--status', 'open', '--json'], root);
    assert.strictEqual(cliCalls.length, 1, '404 -> CLI answers with its own error');
    const timeout: ServeHttp = async (method, _p, p) => {
      if (method === 'POST') {
        throw new ServeUnavailable('timed out', true);
      }
      return fake.http(method, 0, p, undefined, 0);
    };
    const sup2 = new BdServeSupervisor(root, { port: 47998, http: timeout, spawner: fake.spawner });
    await sup2.start();
    await assert.rejects(serveRunner(sup2, cli, () => true, async () => 'a')(['comments', 'add', 'bw-1', '-f', '-', '--json'], root, 'x'), /timed out/);
    assert.strictEqual(cliCalls.length, 1, 'no second comment through the CLI');
    sup.stop();
    sup2.stop();
  });
});
