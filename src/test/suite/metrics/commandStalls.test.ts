import * as assert from 'assert';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { CommandStallMonitor, CommandStallRecord, commandStallsDir, setCommandStallMonitor, watchCommand } from '../../../metrics/commandStalls';
import { doltTarget, probeDisk, probeDolt } from '../../../metrics/stallProbes';

const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-stall-'));

const records = (home: string): CommandStallRecord[] => {
  const dir = commandStallsDir(home);
  return fs.existsSync(dir)
    ? fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as CommandStallRecord))
    : [];
};

/** A monitor on a clock the test moves; `advance` ticks it once a second, as its own timer would. */
function harness() {
  const home = tmp();
  let now = 1_000_000;
  let probes = 0;
  const monitor = new CommandStallMonitor({
    home,
    now: () => now,
    probeDolt: async () => {
      probes++;
      return { ms: 4 };
    },
    probeDisk: async () => ({ ms: 2 }),
  });
  monitor.tick();
  return {
    home,
    monitor,
    probes: () => probes,
    advance(ms: number): void {
      for (let left = ms; left > 0; left -= 1000) {
        now += Math.min(1000, left);
        monitor.tick();
      }
    },
    /** Time passes with no tick: the main loop is blocked. */
    block(ms: number): void {
      now += ms;
    },
  };
}

suite('command stalls (bw-gsgx)', () => {
  test('bd and git commands stalled together over 10 s are recorded with what they waited on, once', async () => {
    const h = harness();
    h.monitor.begin('bd', ['comments', 'add', 'bw-aaaa', 'a private note']);
    h.monitor.begin('git', ['-C', '/repo', 'worktree', 'add', '/x']);
    h.advance(9000);
    await h.monitor.flush();
    assert.deepStrictEqual(records(h.home), []);
    h.advance(20_000);
    await h.monitor.flush();
    const all = records(h.home);
    assert.strictEqual(all.length, 1);
    assert.strictEqual(h.probes(), 1);
    assert.deepStrictEqual(all[0].dolt, { ms: 4 });
    assert.deepStrictEqual(all[0].disk, { ms: 2 });
    assert.strictEqual(all[0].mainLoop.blockedMs, 0);
    assert.ok(all[0].stallMs >= 10_000);
    assert.deepStrictEqual(all[0].commands.map((c) => c.command).sort(), ['bd comments add', 'git worktree add']);
    assert.ok(!JSON.stringify(all[0]).includes('private note'));
  });

  test('one kind alone, or a quick command completing meanwhile, is no stall', async () => {
    const h = harness();
    h.monitor.begin('bd', ['list']);
    h.monitor.begin('bd', ['show', 'bw-aaaa']);
    h.advance(30_000);
    h.monitor.begin('git', ['status']);
    h.advance(8000);
    const quick = h.monitor.begin('git', ['rev-parse', 'HEAD']);
    quick();
    h.advance(4000);
    await h.monitor.flush();
    assert.deepStrictEqual(records(h.home), []);
  });

  test('a network command waiting on the remote does not count', async () => {
    const h = harness();
    h.monitor.begin('bd', ['dolt', 'push']);
    h.monitor.begin('git', ['fetch', 'origin']);
    h.advance(30_000);
    await h.monitor.flush();
    assert.deepStrictEqual(records(h.home), []);
  });

  test('a blocked main loop is recorded, even when the commands end before the next tick', async () => {
    const h = harness();
    const bd = h.monitor.begin('bd', ['list']);
    const git = h.monitor.begin('git', ['status']);
    h.block(15_000);
    bd();
    git();
    h.advance(1000);
    await h.monitor.flush();
    const all = records(h.home);
    assert.strictEqual(all.length, 1);
    assert.ok(all[0].mainLoop.blockedMs >= 13_000, String(all[0].mainLoop.blockedMs));
  });

  test('a second stall after a quiet spell is its own record', async () => {
    const h = harness();
    for (let i = 0; i < 2; i++) {
      const bd = h.monitor.begin('bd', ['list']);
      const git = h.monitor.begin('git', ['status']);
      h.advance(12_000);
      bd();
      git();
      h.advance(60_000);
    }
    await h.monitor.flush();
    assert.strictEqual(records(h.home).length, 2);
  });

  test('a probe that fails is recorded as its error, not lost', async () => {
    const home = tmp();
    let now = 0;
    const monitor = new CommandStallMonitor({ home, now: () => now, probeDolt: () => Promise.reject(new Error('boom')), probeDisk: async () => ({ ms: 1 }) });
    monitor.begin('bd', ['list']);
    monitor.begin('git', ['status']);
    now = 11_000;
    monitor.tick();
    await monitor.flush();
    assert.deepStrictEqual(records(home)[0].dolt, { ms: 0, error: 'boom' });
  });

  test('watchCommand times the call on the installed monitor and passes results and errors through', async () => {
    const h = harness();
    setCommandStallMonitor(h.monitor);
    try {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const bd = watchCommand('bd', ['list'], () => gate.then(() => 'out'));
      const git = watchCommand('git', ['status'], () => gate.then(() => Promise.reject(new Error('nope'))));
      h.advance(12_000);
      release();
      assert.strictEqual(await bd, 'out');
      await assert.rejects(git, /nope/);
      await h.monitor.flush();
      assert.strictEqual(records(h.home).length, 1);
    } finally {
      setCommandStallMonitor(undefined);
    }
    assert.strictEqual(await watchCommand('bd', ['list'], async () => 1), 1);
  });

  test('the disk probe times a small write and leaves nothing behind', async () => {
    const dir = path.join(tmp(), 'probe');
    const r = await probeDisk(dir);
    assert.ok('ms' in r && r.error === undefined);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  });

  test('the Dolt probe says unreachable when nothing listens, and skips an embedded store', async () => {
    const server = net.createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as net.AddressInfo;
    await new Promise<void>((r) => server.close(() => r()));
    const down = await probeDolt({ host: '127.0.0.1', port, user: 'root' });
    assert.ok('error' in down && down.error, JSON.stringify(down));
    const repo = tmp();
    fs.mkdirSync(path.join(repo, '.beads'));
    fs.writeFileSync(path.join(repo, '.beads', 'metadata.json'), '{"dolt_mode":"embedded"}');
    assert.deepStrictEqual(await probeDolt(doltTarget(repo)), { skipped: 'no Dolt server' });
    fs.writeFileSync(path.join(repo, '.beads', 'metadata.json'), '{"dolt_mode":"server"}');
    fs.writeFileSync(path.join(repo, '.beads', 'dolt-server.port'), `${port}\n`);
    assert.deepStrictEqual(doltTarget(repo), { host: '127.0.0.1', port, user: 'root' });
  });
});
