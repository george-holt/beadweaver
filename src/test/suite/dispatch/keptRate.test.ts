import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { CapacityCost, PeriodCost } from '../../../dispatch/capacityCost';
import { fileKeptRateStore, KEPT_RATE_FILE, resolveCapacityCost } from '../../../dispatch/keptRate';

const period = (perMillionTokens: number | undefined, basisCount: number): PeriodCost => ({
  basisCount,
  ...(perMillionTokens === undefined ? {} : { perMillionTokens, typicalShare: perMillionTokens }),
  ownUse: 0,
  ownUseIntervals: 0,
});
const cost = (window: PeriodCost, week: PeriodCost): CapacityCost => ({ window, week });

suite('keptRate (bw-erbt)', () => {
  let dir: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-kept-rate-'));
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = () => path.join(dir, KEPT_RATE_FILE);
  const NOW = () => new Date('2026-11-25T10:00:00.000Z');

  test('a rate learned from 3 or more beads is kept, and survives a reload (a fresh store on the same file)', () => {
    resolveCapacityCost(cost(period(3, 4), period(0.75, 4)), fileKeptRateStore(file()), NOW);
    const reloaded = fileKeptRateStore(file()).read();
    assert.deepStrictEqual(reloaded.window, { perMillionTokens: 3, basisCount: 4, learnedAt: '2026-11-25T10:00:00.000Z' });
    assert.deepStrictEqual(reloaded.week, { perMillionTokens: 0.75, basisCount: 4, learnedAt: '2026-11-25T10:00:00.000Z' });
  });

  test('with no rate from the recent readings, the kept rate gives the share', () => {
    resolveCapacityCost(cost(period(3, 4), period(0.75, 4)), fileKeptRateStore(file()), NOW);
    const later = resolveCapacityCost(cost(period(undefined, 1), period(undefined, 0)), fileKeptRateStore(file()), NOW);
    assert.strictEqual(later.window.perMillionTokens, 3);
    assert.strictEqual(later.week.perMillionTokens, 0.75);
    assert.strictEqual(later.window.basisCount, 4, 'the basis is the one the rate was learned from');
  });

  test('no readings at all (undefined) still uses the kept rate', () => {
    resolveCapacityCost(cost(period(3, 4), period(0.75, 4)), fileKeptRateStore(file()), NOW);
    assert.strictEqual(resolveCapacityCost(undefined, fileKeptRateStore(file()), NOW).week.perMillionTokens, 0.75);
  });

  test('a newer learned rate replaces the kept one, with no change detection', () => {
    resolveCapacityCost(cost(period(3, 4), period(0.75, 4)), fileKeptRateStore(file()), NOW);
    const next = resolveCapacityCost(cost(period(1.5, 6), period(undefined, 0)), fileKeptRateStore(file()), () => new Date('2026-12-01T00:00:00.000Z'));
    assert.strictEqual(next.window.perMillionTokens, 1.5);
    const kept = fileKeptRateStore(file()).read();
    assert.deepStrictEqual(kept.window, { perMillionTokens: 1.5, basisCount: 6, learnedAt: '2026-12-01T00:00:00.000Z' });
    assert.strictEqual(kept.week?.perMillionTokens, 0.75, 'a period with no new rate keeps its old one');
  });

  test('before any rate has been learned there is none: the period has no rate', () => {
    const r = resolveCapacityCost(cost(period(undefined, 2), period(undefined, 0)), fileKeptRateStore(file()), NOW);
    assert.strictEqual(r.window.perMillionTokens, undefined);
    assert.strictEqual(r.week.perMillionTokens, undefined);
    assert.strictEqual(fs.existsSync(file()), false, 'nothing is written when nothing was learned');
  });

  test('a rate of zero (the meter did not move) is not kept and never replaces a kept rate', () => {
    resolveCapacityCost(cost(period(3, 4), period(0.75, 4)), fileKeptRateStore(file()), NOW);
    resolveCapacityCost(cost(period(0, 5), period(0, 5)), fileKeptRateStore(file()), NOW);
    assert.strictEqual(fileKeptRateStore(file()).read().window?.perMillionTokens, 3);
  });

  test('an unreadable or malformed file is no kept rate', () => {
    fs.writeFileSync(file(), '{not json');
    assert.deepStrictEqual(fileKeptRateStore(file()).read(), {});
    fs.writeFileSync(file(), JSON.stringify({ window: { perMillionTokens: 'x' }, week: null }));
    assert.deepStrictEqual(fileKeptRateStore(file()).read(), {});
  });
});
