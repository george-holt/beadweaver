import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { LABEL_CLEANUP_PENDING, LABEL_HUMAN_ONLY, LABEL_NEEDS_MERGE, LABEL_QUEUED, LABEL_RETRYING, LABEL_RUNNING, LABEL_VERIFYING, LABEL_WAITING, LABEL_MERGING, LABEL_PARKED, LABEL_PR_OPEN, LEGACY_LABEL_FAILED, LEGACY_LABEL_HUMAN, LEGACY_LABEL_NEEDS_INPUT, LEGACY_LABEL_SUBMITTED } from '../../../dispatch/conventions';
import { checkEligibility, poolOccupancy, PoolAvailability } from '../../../dispatch/eligibility';
import { readPools } from '../../../dispatch/preferences';
import { bead } from './model/fixture';

/**
 * Invariants of the eligibility check and pool occupancy (bw-jztx.8; src/dispatch/eligibility.ts, docs/design/
 * conventions.md "Eligibility" rules 2, 4 and 5, and "Resource pools (bw-hjrn.4)"). Small finite input spaces, enumerated.
 */

const DISPATCH_LABELS = [LABEL_RUNNING, LABEL_RETRYING, LABEL_VERIFYING, LABEL_WAITING, LABEL_NEEDS_MERGE, LABEL_MERGING, LABEL_PARKED, LABEL_PR_OPEN, LABEL_QUEUED, LABEL_CLEANUP_PENDING, LEGACY_LABEL_NEEDS_INPUT, LEGACY_LABEL_FAILED, LEGACY_LABEL_HUMAN, LEGACY_LABEL_SUBMITTED];
const POOLS = ['pool:gpu', 'pool:plan-e-1'];

/** Every subset of `items`. */
const subsets = <T>(items: readonly T[]): T[][] => items.reduce<T[][]>((acc, x) => [...acc, ...acc.map((s) => [...s, x])], [[]]);

const idOf = (labels: readonly string[], n = 0): string => `bw-${labels.join('_') || 'none'}${n}`.replace(/[^a-z0-9_.-]/gi, '');

suite('eligibility and pool invariants (bw-jztx.8)', () => {
  // conventions.md "Eligibility" rules 2 and 5: no dispatch-* / human-only label and acceptance criteria, else not eligible;
  // every ready bead lands in exactly one of the two lists; a bead without criteria is flagged for the human, not launched.
  test('eligible and ineligible partition the ready beads; an eligible bead has criteria, no dispatch-* and no human-only label', () => {
    const labelSets = subsets([...DISPATCH_LABELS.slice(0, 3), LABEL_HUMAN_ONLY, 'draft', 'pool:gpu', 'other']);
    const ready: Issue[] = labelSets.flatMap((labels, n) => [
      bead(`bw-c${n}`, { labels, acceptanceCriteria: 'does it' }),
      bead(`bw-n${n}`, { labels, acceptanceCriteria: '  ' }),
    ]);
    for (const pools of [undefined, { sizes: { gpu: 1 }, used: { gpu: 1 } }, { sizes: { gpu: 1 }, used: { gpu: 0 } }] as (PoolAvailability | undefined)[]) {
      const result = checkEligibility(ready, pools);
      assert.deepStrictEqual(
        [...result.eligible.map((i) => i.id), ...result.ineligible.map((x) => x.issue.id)].sort(),
        ready.map((i) => i.id).sort(),
      );
      const bad = [
        ...result.eligible.filter((i) => (i.acceptanceCriteria ?? '').trim() === '' || (i.labels ?? []).some((l) => l.startsWith('dispatch-') || l === LABEL_HUMAN_ONLY || l === 'draft')).map((i) => `eligible ${i.id}`),
        ...result.ineligible.filter((x) => x.reasons.length === 0).map((x) => `no reason ${x.issue.id}`),
        ...result.ineligible.filter((x) => x.flagged !== x.reasons.some((r) => r.rule === 'acceptance')).map((x) => `flag ${x.issue.id}`),
      ];
      assert.deepStrictEqual(bad, []);
    }
  });

  // conventions.md "Eligibility" rule 4 and the pools paragraph: a full pool is no longer eligible; a pool with room, an
  // undeclared pool, or no `pools` at all never blocks.
  test('a bead is blocked by pool exactly when a pool it names is declared and full', () => {
    const bad: string[] = [];
    for (const size of [1, 2]) {
      for (const usedGpu of [0, 1, 2, 3]) {
        for (const declared of [true, false]) {
          for (const labels of subsets(['pool:gpu', 'pool:other'])) {
            const pools: PoolAvailability = { sizes: declared ? { gpu: size } : {}, used: { gpu: usedGpu, other: 5 } };
            const { eligible } = checkEligibility([bead('bw-x', { labels })], pools);
            const full = declared && labels.includes('pool:gpu') && usedGpu >= size;
            if ((eligible.length === 1) === full) {
              bad.push(`size ${size} used ${usedGpu} declared ${declared} labels ${labels.join(',')}`);
            }
          }
        }
      }
    }
    assert.deepStrictEqual(bad, []);
  });

  // The headline rule: "running beads never exceed a pool's size". Admit ready beads one at a time the way the launcher
  // does (`doLaunch` re-reads occupancy per launch, launcher.ts:721): from any start within the size, no admission pushes
  // a pool past it. Occupancy comes from `poolOccupancy`, sizes from `readPools`, exactly the production pairing.
  test('admitting eligible beads one at a time never takes a pool past its size, from any starting occupancy', () => {
    const bad: string[] = [];
    for (const size of [1, 2, 3]) {
      for (const running of [0, 1, 2, 3]) {
        for (const candidates of [1, 2, 4]) {
          for (const pool of ['gpu', 'plan-e-1']) {
            const label = `pool:${pool}`;
            const sizes = readPools((k) => (k === 'pools' ? { [pool]: size } : undefined), 8);
            const beads: Issue[] = [
              ...Array.from({ length: running }, (_, n) => bead(`bw-r${n}`, { status: 'in_progress', labels: [LABEL_RUNNING, label] })),
            ];
            const ready = Array.from({ length: candidates }, (_, n) => bead(`bw-q${n}`, { labels: [label] }));
            for (const next of ready) {
              const occ = poolOccupancy(beads);
              const { eligible } = checkEligibility([next], { sizes, used: occ.used, holders: occ.holders });
              if (eligible.length === 1) {
                beads.push({ ...next, status: 'in_progress', labels: [LABEL_RUNNING, label] });
              }
            }
            const used = poolOccupancy(beads).used[pool] ?? 0;
            if (running <= size && used > size) {
              bad.push(`${pool} size ${size}: ${running} running + ${candidates} candidates -> ${used}`);
            }
          }
        }
      }
    }
    assert.deepStrictEqual(bad, []);
  });

  // preferences.ts:35-40 and conventions.md pools paragraph: an undeclared `pool:plan-*` pool is size 1; a declared one keeps its
  // size; any other undeclared name is unconstrained; the default is a lookup fallback, not a listed entry.
  test('readPools: an undeclared plan-* pool is size 1, a declared one keeps its size, anything else undeclared has none', () => {
    const sizes = readPools((k) => (k === 'pools' ? { 'plan-big-1': 3, gpu: 2, junk: 0, worse: 'x' } : undefined), 6);
    assert.strictEqual(sizes['plan-new-1'], 1);
    assert.strictEqual(sizes['plan-big-1'], 3);
    assert.strictEqual(sizes.gpu, 2);
    assert.strictEqual(sizes.sessions, 6);
    assert.strictEqual(sizes.unlisted, undefined);
    assert.strictEqual(sizes.junk, undefined);
    assert.strictEqual(sizes.worse, undefined);
    assert.deepStrictEqual(Object.keys(sizes).sort(), ['gpu', 'plan-big-1', 'sessions']);
    for (const bad of [null, [], 'x', 4]) {
      assert.strictEqual(readPools(() => bad, 6)['plan-z-9'], 1);
      assert.deepStrictEqual(Object.keys(readPools(() => bad, 6)), ['sessions']);
    }
  });

  // eligibility.ts:87-95 (poolOccupancy): in session holds every pool it names; a plan pool is also held until the bead
  // lands (every dispatch-* but queued and cleanup-pending); a queued, cleanup-pending, closed or non-dispatched bead holds none.
  test('poolOccupancy: who holds which pool, for every dispatch state and status', () => {
    const bad: string[] = [];
    for (const state of [undefined, ...DISPATCH_LABELS]) {
      for (const status of ['open', 'in_progress', 'closed'] as const) {
        for (const names of subsets(POOLS)) {
          const labels = [...(state ? [state] : []), ...names];
          const occ = poolOccupancy([bead(idOf(labels), { status, labels })]);
          for (const pool of POOLS) {
            const plan = pool.startsWith('pool:plan-');
            const inSession = state === LABEL_RUNNING || state === LABEL_RETRYING;
            const landing = state !== undefined && state !== LABEL_QUEUED && state !== LABEL_CLEANUP_PENDING;
            const holds = names.includes(pool) && status !== 'closed' && (inSession || (plan && landing));
            const name = pool.slice('pool:'.length);
            if ((occ.used[name] ?? 0) !== (holds ? 1 : 0) || (occ.holders[name]?.length ?? 0) !== (holds && plan ? 1 : 0)) {
              bad.push(`${state ?? 'no dispatch label'} ${status} ${names.join(',') || 'no pool'} -> ${name}: used ${occ.used[name] ?? 0}, holders ${occ.holders[name]?.length ?? 0}`);
            }
          }
          if (Object.keys(occ.holders).some((n) => !n.startsWith('plan-'))) {
            bad.push(`non-plan holder for ${labels.join(',')}`);
          }
        }
      }
    }
    assert.deepStrictEqual(bad, []);
  });

  // eligibility.ts:93-95: "the one holder is what a waiting bead waits on": a plan pool at size 1 with a holder blocks the
  // next bead of the group in every landing state, and frees once the holder is queued, cleaned up or closed.
  test('a plan pool of size 1 blocks the next bead until its holder has landed', () => {
    const sizes = readPools(() => undefined, 8);
    const bad: string[] = [];
    for (const state of DISPATCH_LABELS) {
      const holder = bead('bw-holder', { status: 'in_progress', labels: [state, 'pool:plan-e-1'] });
      const occ = poolOccupancy([holder]);
      const { eligible, ineligible } = checkEligibility([bead('bw-next', { labels: ['pool:plan-e-1'] })], { sizes, used: occ.used, holders: occ.holders });
      const holds = state !== LABEL_QUEUED && state !== LABEL_CLEANUP_PENDING;
      const waitsOnHolder = ineligible[0]?.reasons.find((r) => r.rule === 'pool')?.holder?.id === 'bw-holder';
      if (holds ? eligible.length !== 0 || !waitsOnHolder : eligible.length !== 1) {
        bad.push(state);
      }
    }
    assert.deepStrictEqual(bad, []);
  });

  test('the sweeps above run in well under a second', () => {
    const started = performance.now();
    checkEligibility(
      subsets(['pool:gpu', 'pool:plan-e-1', LABEL_RUNNING, 'x', 'y', 'z']).map((labels, n) => bead(`bw-t${n}`, { labels })),
      { sizes: { gpu: 1 }, used: { gpu: 1 } },
    );
    assert.ok(performance.now() - started < 1000);
  });
});
