import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { CapacityReading, CapacitySource, CapacityStore } from '../../../dispatch/capacity';
import { capacitySourceFromEnv, DEMO_CAPACITY_ENV, demoCapacitySource, parseDemoCapacity } from '../../../dispatch/demoCapacity';
import { buildCapacityMeters } from '../../../views/dispatchPanelModel';

const START = new Date('2026-10-22T10:00:00.000Z');
const MIN = 60_000;

/** A live source that counts its calls, so a test can tell whether the probe ran at all. */
function countingLive(reading: CapacityReading | undefined): { factory: () => CapacitySource; built: () => number; calls: () => number } {
  let built = 0;
  let calls = 0;
  return {
    factory: () => {
      built++;
      return async () => {
        calls++;
        return reading;
      };
    },
    built: () => built,
    calls: () => calls,
  };
}

const LIVE: CapacityReading = {
  window: { utilization: 12, resetsAt: '2026-10-22T12:00:00.000Z' },
  week: { utilization: 34, resetsAt: '2026-10-25T10:00:00.000Z' },
  observedAt: START.toISOString(),
  sessionId: 'probe-1',
};

suite('capacitySourceFromEnv: no override is the live probe (bw-tgnf AC1)', () => {
  test(`${DEMO_CAPACITY_ENV} unset: the store reads the live probe, exactly as before`, async () => {
    const live = countingLive(LIVE);
    const { source, demo } = capacitySourceFromEnv({}, live.factory, () => assert.fail('no file is read without the override'));
    assert.strictEqual(demo, false);
    const store = new CapacityStore(source);
    await store.refresh();
    assert.strictEqual(live.calls(), 1);
    assert.deepStrictEqual(store.latest(), LIVE);
  });

  test(`${DEMO_CAPACITY_ENV} set to an empty string is still unset: live probe`, async () => {
    const live = countingLive(LIVE);
    const { demo } = capacitySourceFromEnv({ [DEMO_CAPACITY_ENV]: '  ' }, live.factory, () => assert.fail('no file is read'));
    assert.strictEqual(demo, false);
    assert.strictEqual(live.built(), 1);
  });

  test('a failed live probe still keeps the last good reading (CapacityStore unchanged)', async () => {
    let next: CapacityReading | undefined = LIVE;
    const store = new CapacityStore(async () => next);
    await store.refresh();
    next = undefined;
    await store.refresh();
    assert.deepStrictEqual(store.latest(), LIVE);
  });
});

suite('capacitySourceFromEnv: a set reading replaces the probe (bw-tgnf AC2, AC5)', () => {
  const FILE = JSON.stringify({ window: { utilization: 82, resetsInMinutes: 40 }, week: { utilization: 61, resetsInMinutes: 1800 } });

  test('the set window and week utilization and reset times reach the store, and the live probe is never built or called', async () => {
    const live = countingLive(LIVE);
    let now = START;
    const { source, demo } = capacitySourceFromEnv({ [DEMO_CAPACITY_ENV]: 'C:/demo/capacity.json' }, live.factory, (p) => {
      assert.strictEqual(p, 'C:/demo/capacity.json');
      return FILE;
    }, () => now);
    assert.strictEqual(demo, true);
    const store = new CapacityStore(source);
    now = new Date(START.getTime() + 5 * MIN);
    await store.refresh();
    assert.strictEqual(live.built(), 0);
    assert.strictEqual(live.calls(), 0);
    const r = store.latest()!;
    assert.deepStrictEqual(r.window, { utilization: 82, resetsAt: new Date(START.getTime() + 40 * MIN).toISOString() });
    assert.deepStrictEqual(r.week, { utilization: 61, resetsAt: new Date(START.getTime() + 1800 * MIN).toISOString() });
    assert.strictEqual(r.observedAt, now.toISOString());
  });

  test('reset times are relative to when the source starts, so two takes recorded days apart draw identical meters', async () => {
    const meterAt = async (start: Date) => {
      const source = demoCapacitySource(parseDemoCapacity(FILE), () => start);
      const store = new CapacityStore(source);
      await store.refresh();
      return buildCapacityMeters(store.latest(), start.getTime() + 2 * MIN);
    };
    const monday = await meterAt(START);
    const friday = await meterAt(new Date(START.getTime() + 4 * 24 * 60 * MIN + 17 * MIN));
    // Tooltips name the reset clock time, which differs by take; everything else the meter draws is the same.
    const strip = (ms: ReturnType<typeof buildCapacityMeters>) => ms.map(({ tooltip, ...rest }) => ({ ...rest, tooltip: tooltip.replace(/resets [^(]*\(/, 'resets (') }));
    assert.deepStrictEqual(strip(friday), strip(monday));
    assert.ok(monday[0].projection, 'a window 40 minutes from reset is far enough in to project');
    assert.strictEqual(monday[0].usedLabel, '82% used');
    assert.strictEqual(monday[1].usedLabel, '61% used');
  });

  test('steps: the reading in force is the last step whose atSeconds has passed, so the meter can climb during a take', async () => {
    let now = START;
    const steps = parseDemoCapacity(JSON.stringify({
      steps: [
        { window: { utilization: 40, resetsInMinutes: 90 }, week: { utilization: 50, resetsInMinutes: 3000 } },
        { atSeconds: 30, window: { utilization: 70, resetsInMinutes: 90 }, week: { utilization: 52, resetsInMinutes: 3000 } },
        { atSeconds: 60, window: { utilization: 95, resetsInMinutes: 90 }, week: { utilization: 55, resetsInMinutes: 3000 } },
      ],
    }));
    const store = new CapacityStore(demoCapacitySource(steps, () => now));
    const used = async (afterSeconds: number) => {
      now = new Date(START.getTime() + afterSeconds * 1000);
      await store.refresh();
      return store.latest()!.window!.utilization;
    };
    assert.deepStrictEqual([await used(0), await used(29), await used(30), await used(59), await used(600)], [40, 40, 70, 70, 95]);
  });

  test('a window set to null shows as no reading, the same as the probe reporting none', async () => {
    const steps = parseDemoCapacity(JSON.stringify({ window: null, week: { utilization: 10, resetsInMinutes: 60 } }));
    const store = new CapacityStore(demoCapacitySource(steps, () => START));
    await store.refresh();
    assert.strictEqual(store.latest()!.window, undefined);
    assert.strictEqual(buildCapacityMeters(store.latest(), START.getTime())[0].usedLabel, 'No reading');
  });

  test('"extraUsage": {"isEnabled": false} reaches the reading, so billing classifies as plan and not plan+extra; absent it carries no field (bw-qwwa)', async () => {
    const read = async (doc: object): Promise<CapacityReading> => {
      const store = new CapacityStore(demoCapacitySource(parseDemoCapacity(JSON.stringify(doc)), () => START));
      await store.refresh();
      return store.latest()!;
    };
    const week = { utilization: 10, resetsInMinutes: 60 };
    assert.strictEqual((await read({ week, extraUsage: { isEnabled: false } })).extraUsage?.isEnabled, false);
    assert.strictEqual((await read({ week, extraUsage: { isEnabled: true } })).extraUsage?.isEnabled, true);
    assert.strictEqual((await read({ week })).extraUsage, undefined);
    assert.throws(() => parseDemoCapacity(JSON.stringify({ week, extraUsage: { isEnabled: 'no' } })), /extraUsage/);
  });

  test('an unreadable or malformed override never falls back to the live probe: it warns and shows no reading', async () => {
    for (const read of [() => { throw new Error('ENOENT'); }, () => '{not json', () => JSON.stringify({ window: { utilization: 'lots', resetsInMinutes: 5 } })]) {
      const live = countingLive(LIVE);
      const warnings: string[] = [];
      const { source, demo } = capacitySourceFromEnv({ [DEMO_CAPACITY_ENV]: 'x.json' }, live.factory, read, () => START, (m) => warnings.push(m));
      assert.strictEqual(demo, true);
      const store = new CapacityStore(source);
      await store.refresh();
      assert.strictEqual(store.latest(), undefined);
      assert.strictEqual(live.calls(), 0);
      assert.strictEqual(warnings.length, 1);
      assert.match(warnings[0], new RegExp(DEMO_CAPACITY_ENV));
    }
  });
});

suite('demo capacity example files parse (bw-tgnf AC6)', () => {
  const dir = path.resolve(__dirname, '../../../../docs/demos/capacity-overrides');
  test('every example under docs/demos/capacity-overrides/ is a valid override', () => {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    assert.ok(files.length > 0, `no example files in ${dir}`);
    for (const f of files) {
      assert.doesNotThrow(() => parseDemoCapacity(fs.readFileSync(path.join(dir, f), 'utf8')), f);
    }
  });
});
