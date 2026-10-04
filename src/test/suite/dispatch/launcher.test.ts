import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { Launcher, LauncherBackend, SessionTerminals } from '../../../dispatch/launcher';

function bead(id: string, footprint: string[] = [`src/${id}/**`], over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: id,
    status: 'open',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works.',
    metadata: { footprint: JSON.stringify(footprint) },
    labels: [],
    dependencies: [],
    ...over,
  };
}

/** Stateful in-memory bd: every call yields to the event loop so concurrent launches really interleave. */
class FakeBackend implements LauncherBackend {
  readonly writes: string[] = [];
  failAdd = false;
  constructor(readonly beads: Issue[]) {}
  private async tick<T>(v: T): Promise<T> {
    await new Promise((r) => setImmediate(r));
    return JSON.parse(JSON.stringify(v));
  }
  ready() {
    return this.tick(this.beads.filter((b) => b.status === 'open'));
  }
  list() {
    return this.tick(this.beads);
  }
  show(id: string) {
    return this.tick(this.beads.find((b) => b.id === id)!);
  }
  async addLabel(id: string, label: string) {
    await new Promise((r) => setImmediate(r));
    if (this.failAdd) {
      throw new Error('bd down');
    }
    this.writes.push(`add ${id} ${label}`);
    const b = this.beads.find((x) => x.id === id)!;
    b.labels = [...(b.labels ?? []), label];
    b.status = 'in_progress';
  }
  async removeLabel(id: string, label: string) {
    await new Promise((r) => setImmediate(r));
    this.writes.push(`remove ${id} ${label}`);
    const b = this.beads.find((x) => x.id === id)!;
    b.labels = (b.labels ?? []).filter((l) => l !== label);
  }
}

class FakeTerminals implements SessionTerminals {
  readonly opened: { id: string; command: string }[] = [];
  readonly focused: string[] = [];
  live = new Set<string>();
  failOpen = false;
  open(id: string, command: string) {
    if (this.failOpen) {
      throw new Error('no shell');
    }
    this.opened.push({ id, command });
    this.live.add(id);
  }
  focus(id: string) {
    this.focused.push(id);
    return this.live.has(id);
  }
}

function setup(beads: Issue[], max = 2) {
  const backend = new FakeBackend(beads);
  const terminals = new FakeTerminals();
  const launcher = new Launcher(backend, terminals, () => max);
  return { backend, terminals, launcher };
}

const reason = (r: unknown) => (r as { reason: string }).reason;
const message = (r: unknown) => (r as { message: string }).message;

suite('Launcher.launch', () => {
  test('launches an eligible bead: label written, then terminal opened running /dispatch', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running']);
    assert.deepStrictEqual(terminals.opened, [{ id: 'bw-a', command: 'claude "/dispatch bw-a"' }]);
  });

  test('refuses an ineligible bead, naming every reason; no write, no terminal', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', [], { acceptanceCriteria: '' })]);
    const result = await launcher.launch('bw-a');
    assert.strictEqual(result.launched, false);
    assert.strictEqual(reason(result), 'ineligible');
    assert.match(message(result), /footprint/);
    assert.match(message(result), /acceptance/);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('refuses a bead that is not ready (already in progress, or unknown)', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', undefined, { status: 'in_progress' })]);
    assert.strictEqual(reason(await launcher.launch('bw-a')), 'not-ready');
    assert.strictEqual(reason(await launcher.launch('bw-zzz')), 'not-ready');
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('refuses when running sessions are at the cap', async () => {
    const running = (id: string) => bead(id, [`src/${id}/**`], { status: 'in_progress', labels: ['dispatch-running'] });
    const { backend, terminals, launcher } = setup([running('bw-r1'), running('bw-r2'), bead('bw-a')], 2);
    const result = await launcher.launch('bw-a');
    assert.strictEqual(reason(result), 'cap');
    assert.match(message(result), /2/);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });

  test('only dispatch-running counts towards the cap, and the cap is read at each launch', async () => {
    const human = bead('bw-h', ['x/**'], { status: 'in_progress', labels: ['dispatch-human'] });
    let max = 1;
    const launcher = new Launcher(new FakeBackend([human, bead('bw-a'), bead('bw-b')]), new FakeTerminals(), () => max);
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.strictEqual(reason(await launcher.launch('bw-b')), 'cap');
    max = 2;
    assert.deepStrictEqual(await launcher.launch('bw-b'), { launched: true });
  });

  test('two concurrent launches over the cap: exactly one wins', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a'), bead('bw-b')], 1);
    const results = await Promise.all([launcher.launch('bw-a'), launcher.launch('bw-b')]);
    assert.strictEqual(results.filter((r) => r.launched).length, 1);
    assert.strictEqual(backend.writes.length, 1);
    assert.strictEqual(terminals.opened.length, 1);
  });

  test('two concurrent launches with overlapping footprints: exactly one wins, the other names the overlap', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', ['src/shared/**']), bead('bw-b', ['src/shared/x.ts'])], 5);
    const results = await Promise.all([launcher.launch('bw-a'), launcher.launch('bw-b')]);
    const loser = results.find((r) => !r.launched);
    assert.strictEqual(results.filter((r) => r.launched).length, 1);
    assert.strictEqual(reason(loser), 'ineligible');
    assert.match(message(loser), /overlaps/);
    assert.strictEqual(backend.writes.length, 1);
    assert.strictEqual(terminals.opened.length, 1);
  });

  test('two concurrent launches of the same bead: exactly one wins', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')], 5);
    const results = await Promise.all([launcher.launch('bw-a'), launcher.launch('bw-a')]);
    assert.strictEqual(results.filter((r) => r.launched).length, 1);
    assert.strictEqual(backend.writes.length, 1);
    assert.strictEqual(terminals.opened.length, 1);
  });

  test('a failed label write opens no terminal and rejects; the next launch is not blocked by it', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    backend.failAdd = true;
    await assert.rejects(launcher.launch('bw-a'), /bd down/);
    assert.deepStrictEqual(terminals.opened, []);
    backend.failAdd = false;
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
  });

  test('a failed terminal open rolls the label back and rejects, so the bead is not stuck running', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    terminals.failOpen = true;
    await assert.rejects(launcher.launch('bw-a'), /no shell/);
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-running', 'remove bw-a dispatch-running']);
  });

  test('rejects an id that is not safe on a command line, before any call', async () => {
    const { backend, terminals, launcher } = setup([]);
    await assert.rejects(launcher.launch('bw-a" ; calc'), /Not a valid/);
    assert.deepStrictEqual(backend.writes, []);
    assert.deepStrictEqual(terminals.opened, []);
  });
});

suite('Launcher.takeover', () => {
  const running = () => bead('bw-a', ['src/a/**'], { status: 'in_progress', labels: ['dispatch-running'] });

  test('focuses the terminal and swaps dispatch-running for dispatch-human', async () => {
    const { backend, terminals, launcher } = setup([running()]);
    terminals.live.add('bw-a');
    assert.deepStrictEqual(await launcher.takeover('bw-a'), { tookOver: true });
    assert.deepStrictEqual(terminals.focused, ['bw-a']);
    assert.deepStrictEqual(backend.writes, ['add bw-a dispatch-human', 'remove bw-a dispatch-running']);
    assert.deepStrictEqual(backend.beads[0].labels, ['dispatch-human']);
  });

  test('refuses when there is no session terminal for the bead; writes nothing', async () => {
    const { backend, launcher } = setup([running()]);
    const result = await launcher.takeover('bw-a');
    assert.strictEqual(result.tookOver, false);
    assert.strictEqual(reason(result), 'no-terminal');
    assert.deepStrictEqual(backend.writes, []);
  });

  test('refuses a bead that is not under a dispatch label', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a')]);
    terminals.live.add('bw-a');
    assert.strictEqual(reason(await launcher.takeover('bw-a')), 'not-dispatched');
    assert.deepStrictEqual(backend.writes, []);
  });

  test('a bead already dispatch-human just refocuses, no label write', async () => {
    const { backend, terminals, launcher } = setup([bead('bw-a', [], { status: 'in_progress', labels: ['dispatch-human'] })]);
    terminals.live.add('bw-a');
    assert.deepStrictEqual(await launcher.takeover('bw-a'), { tookOver: true });
    assert.deepStrictEqual(backend.writes, []);
  });
});
