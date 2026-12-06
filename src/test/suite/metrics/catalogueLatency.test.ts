import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { ActionLatency, LatencySample } from '../../../metrics/actionLatency';
import { CatalogueLatency, LATENCY_DEFINITIONS, LATENCY_EXEMPT, beadIdOfArg, latencyGaps, setCatalogueLatency, timedCommand } from '../../../metrics/catalogueLatency';
import { FORM_CLASS } from '../../../metrics/formLatency';
import { BD_WRITE_CLASS } from '../../../metrics/stateLatency';
import { ACTION_CATALOGUE } from '../../../views/actionCatalogue';

const rig = (pending: Map<string, string> = new Map()) => {
  let t = 0;
  const samples: LatencySample[] = [];
  const latency = new ActionLatency({
    sink: { append: (s) => void samples.push(s), flush: async () => undefined },
    now: () => t,
    wall: () => new Date('2026-11-05T10:00:00Z'),
    setTimer: () => 1,
    clearTimer: () => undefined,
    build: { commit: 'abc1234', dirty: false },
  });
  const withoutId = new Set(ACTION_CATALOGUE.filter((e) => !e.withId).map((e) => e.command));
  const catalogue = new CatalogueLatency(latency, (id) => pending.get(id), undefined, withoutId);
  return { samples, catalogue, pending, tick: (ms: number) => void (t += ms) };
};

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

suite('catalogue latency parity (bw-pjwd.8)', () => {
  test('AC1 latency parity: every ACTION_CATALOGUE entry has a latency definition or a LATENCY_EXEMPT entry with a reason', () => {
    assert.deepStrictEqual(latencyGaps(ACTION_CATALOGUE), []);
  });

  test('AC1 latency parity: a fake catalogue entry with neither a definition nor an exemption fails', () => {
    const gaps = latencyGaps([...ACTION_CATALOGUE, { command: 'beadweaver.fakeVerb' }]);
    assert.strictEqual(gaps.length, 1);
    assert.match(gaps[0], /beadweaver\.fakeVerb: no latency definition/);
  });

  test('AC1 latency parity: an exemption without a reason, or one that is also defined, fails', () => {
    assert.match(latencyGaps([{ command: 'x' }], {}, [{ command: 'x', reason: '  ' }])[0], /exempt without a reason/);
    assert.match(latencyGaps([{ command: 'x' }], { x: { class: 'bd write', views: [] } }, [{ command: 'x', reason: 'r' }])[0], /both defined and exempt/);
  });

  test('AC1 latency parity: no definition or exemption names a command that is not in the catalogue', () => {
    const known = new Set(ACTION_CATALOGUE.map((e) => e.command));
    const stale = [...Object.keys(LATENCY_DEFINITIONS), ...LATENCY_EXEMPT.map((e) => e.command)].filter((c) => !known.has(c));
    assert.deepStrictEqual(stale, []);
  });

  test('AC1 latency parity: every definition has a class, and the already-timed verbs use the class their recorder uses', () => {
    for (const [command, def] of Object.entries(LATENCY_DEFINITIONS)) {
      assert.ok(['local form', 'bd write', 'external', 'long running'].includes(def.class), command);
      assert.ok(def.views.length > 0, `${command} names its expected views`);
      if (def.timedBy === 'form') {
        assert.strictEqual(def.class, FORM_CLASS, command);
      }
      if (def.timedBy === 'state') {
        assert.strictEqual(def.class, BD_WRITE_CLASS, command);
      }
    }
  });
});

suite('catalogue latency (bw-pjwd.8)', () => {
  const generic = Object.entries(LATENCY_DEFINITIONS).filter(([, d]) => !d.timedBy);
  const withId = new Map(ACTION_CATALOGUE.map((e) => [e.command, e.withId]));

  for (const [command, def] of generic) {
    test(`AC2 catalogue latency: ${command} writes one sample with class ${def.class}`, async () => {
      // A completed-mark verb leaves its pending mark on the row until a model refresh shows the result.
      const r = rig(def.completed ? new Map([['bw-1', def.completed]]) : new Map());
      const handler = timedCommand(command, async (_arg?: unknown) => 'result');
      setCatalogueLatency(r.catalogue);
      try {
        assert.strictEqual(await handler(withId.get(command) === false ? undefined : 'bw-1'), 'result');
        if (def.completed) {
          assert.strictEqual(r.samples.length, 0, 'held open for its completed mark');
          r.pending.delete('bw-1');
          r.catalogue.snapshot();
        }
      } finally {
        setCatalogueLatency(undefined);
      }
      assert.strictEqual(r.samples.length, 1);
      assert.strictEqual(r.samples[0].action, command);
      assert.strictEqual(r.samples[0].class, def.class);
      assert.strictEqual(r.samples[0].outcome, 'ok');
      assert.strictEqual(r.samples[0].marks.actual.completedMs !== undefined, def.completed !== undefined);
    });
  }

  test('AC2 catalogue latency: Merge records a completed mark once its pending mark resolves, after the shown mark', async () => {
    const r = rig(new Map([['bw-1', 'merge']]));
    const run = r.catalogue.wrap('beadweaver.mergeBead', async (_id: string) => void r.tick(10));
    await run('bw-1');
    assert.strictEqual(r.samples.length, 0, 'the handler returned but the merge has not landed');
    r.tick(5000);
    r.pending.delete('bw-1');
    r.catalogue.snapshot();
    assert.strictEqual(r.samples.length, 1);
    const m = r.samples[0].marks.actual;
    assert.strictEqual(m.shownMs, 10);
    assert.strictEqual(m.completedMs, 5010);
  });

  test('AC2 catalogue latency: Verify now records a completed mark at once when it left no pending mark (it refused)', async () => {
    const r = rig();
    await r.catalogue.wrap('beadweaver.verifyNowBead', async (_id: string) => undefined)('bw-1');
    assert.strictEqual(r.samples.length, 1);
    assert.notStrictEqual(r.samples[0].marks.actual.completedMs, undefined);
  });

  test('AC2 catalogue latency: a failure the handler showed ends the sample failed with the reason', async () => {
    const r = rig(new Map([['bw-1', 'merge']]));
    await r.catalogue.wrap('beadweaver.mergeBead', async (_id: string) => {
      r.catalogue.failed('bw-1', 'Not merged: checks failed');
    })('bw-1');
    assert.strictEqual(r.samples.length, 1);
    assert.strictEqual(r.samples[0].outcome, 'failed');
    assert.strictEqual(r.samples[0].reason, 'Not merged: checks failed');
  });

  test('AC2 catalogue latency: a handler that throws ends the sample failed and still throws', async () => {
    const r = rig();
    const run = r.catalogue.wrap('beadweaver.stopBead', async (_id: string) => {
      throw new Error('boom');
    });
    await assert.rejects(() => run('bw-1'), /boom/);
    assert.strictEqual(r.samples[0].outcome, 'failed');
    assert.strictEqual(r.samples[0].reason, 'boom');
  });

  test('AC2 catalogue latency: a verb that needs an id and is given none (a palette pick) is not timed', async () => {
    const r = rig();
    await r.catalogue.wrap('beadweaver.stopBead', async (_id?: string) => undefined)(undefined);
    assert.strictEqual(r.samples.length, 0);
  });

  test('AC2 catalogue latency: a verb that already has its own recorder, or is exempt, is not wrapped again', () => {
    const r = rig();
    const fn = async () => undefined;
    for (const command of ['beadweaver.launchBead', 'beadweaver.holdBead', 'beadweaver.openBead', 'beadweaver.copyBeadId']) {
      assert.strictEqual(r.catalogue.wrap(command, fn), fn, command);
    }
  });

  test('AC2 catalogue latency: an external verb is arrival = the editor opened, not a proxy', async () => {
    const r = rig();
    await r.catalogue.wrap('beadweaver.diffBead', async (_id: string) => undefined)('bw-1');
    assert.strictEqual(r.samples[0].class, 'external');
    assert.strictEqual(r.samples[0].proxy, false);
    await r.catalogue.wrap('beadweaver.stopBead', async (_id: string) => undefined)('bw-2');
    assert.strictEqual(r.samples[1].proxy, true);
  });

  test('beadIdOfArg reads a bare id, a row, an Issues node and an ask row', () => {
    assert.strictEqual(beadIdOfArg('bw-1'), 'bw-1');
    assert.strictEqual(beadIdOfArg({ id: 'bw-2' }), 'bw-2');
    assert.strictEqual(beadIdOfArg({ issue: { id: 'bw-3' } }), 'bw-3');
    assert.strictEqual(beadIdOfArg({ ask: { beadId: 'bw-4' } }), 'bw-4');
    assert.strictEqual(beadIdOfArg(undefined), undefined);
  });
});

suite('catalogue latency observational (bw-pjwd.8)', () => {
  test('AC3 observational: the wrapper passes arguments and the result through untouched and never touches a view', async () => {
    const r = rig();
    const seen: unknown[][] = [];
    const run = r.catalogue.wrap('beadweaver.stopBead', async (...args: unknown[]) => {
      seen.push(args);
      return { ok: true };
    });
    const arg = { id: 'bw-1', beadState: 'in-session' };
    assert.deepStrictEqual(await run(arg, 2), { ok: true });
    assert.deepStrictEqual(seen, [[arg, 2]]);
  });

  test('AC3 observational: the module imports nothing from vscode and asks no view to paint', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'metrics', 'catalogueLatency.ts'), 'utf8');
    assert.ok(!/from 'vscode'/.test(src));
    assert.ok(!/postMessage|requestPaint|setHtml|\.reveal\(|executeCommand/.test(src));
  });
});
