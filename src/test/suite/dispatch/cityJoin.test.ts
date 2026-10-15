import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { CityFacts, CityJoinRow, joinCityFacts, META_BW_ORIGIN, META_CLAIMED_AT, META_WORK_OUTCOME } from '../../../dispatch/cityJoin';

const NOW = Date.parse('2026-10-15T00:00:00Z');

const cityBead = (id: string, over: Partial<Issue> = {}): Issue => ({
  id,
  title: `City ${id}`,
  status: 'in_progress',
  priority: 2,
  issueType: 'task',
  assignee: 's-worker-1',
  createdAt: '2026-10-14T00:00:00Z',
  updatedAt: '2026-10-14T00:00:00Z',
  dependencies: [],
  metadata: { [META_BW_ORIGIN]: 'bw-xxxx', [META_CLAIMED_AT]: '2026-10-14T00:10:00Z' },
  ...over,
});

suite('city join (bw-hs8.4)', () => {
  test('AC1: a U with a matching C gets the city fields attached', () => {
    const facts = joinCityFacts({
      cityIssues: [cityBead('ci-1', { metadata: { [META_BW_ORIGIN]: 'bw-xxxx', [META_WORK_OUTCOME]: 'shipped' } })],
      userReadAt: NOW,
      cityReadAt: NOW,
      staleAfterMs: 60_000,
    });
    const row = facts.get('bw-xxxx');
    assert.ok(row, 'bw-xxxx should have a joined row');
    assert.deepStrictEqual(row.facts, { sessionId: 's-worker-1', activity: 'in_progress', claimedAt: undefined, outcome: 'shipped' });
    assert.strictEqual(row.stale, undefined);
  });

  test('AC2: a U with no matching C is unaffected (no city fields present)', () => {
    const facts = joinCityFacts({
      cityIssues: [cityBead('ci-1', { metadata: { [META_BW_ORIGIN]: 'bw-other' } })],
      userReadAt: NOW,
      cityReadAt: NOW,
      staleAfterMs: 60_000,
    });
    assert.strictEqual(facts.get('bw-xxxx'), undefined);
    assert.strictEqual(facts.size, 1);
  });

  test('AC2b: a city bead with no bw_origin at all never produces an entry', () => {
    const facts = joinCityFacts({
      cityIssues: [cityBead('ci-1', { metadata: {} })],
      userReadAt: NOW,
      cityReadAt: NOW,
      staleAfterMs: 60_000,
    });
    assert.strictEqual(facts.size, 0);
  });

  test('AC3: no staleness reported when the skew is at or under the configured threshold', () => {
    const facts = joinCityFacts({
      cityIssues: [cityBead('ci-1')],
      userReadAt: NOW,
      cityReadAt: NOW + 30_000,
      staleAfterMs: 60_000,
    });
    assert.strictEqual(facts.get('bw-xxxx')?.stale, undefined);
  });

  test('AC3: staleness is reported, naming the user store, when the city read is newer by more than the threshold', () => {
    const facts = joinCityFacts({
      cityIssues: [cityBead('ci-1')],
      userReadAt: NOW,
      cityReadAt: NOW + 10 * 60_000,
      staleAfterMs: 5 * 60_000,
    });
    assert.strictEqual(facts.get('bw-xxxx')?.stale, 'user');
  });

  test('AC3: staleness is reported, naming the city store, when the city read is older by more than the threshold', () => {
    const facts = joinCityFacts({
      cityIssues: [cityBead('ci-1')],
      userReadAt: NOW,
      cityReadAt: NOW - 10 * 60_000,
      staleAfterMs: 5 * 60_000,
    });
    assert.strictEqual(facts.get('bw-xxxx')?.stale, 'city');
  });

  test('AC3: a C newer than its U by exactly the threshold is still tolerated (strictly greater is required)', () => {
    const facts = joinCityFacts({
      cityIssues: [cityBead('ci-1')],
      userReadAt: NOW,
      cityReadAt: NOW + 5 * 60_000,
      staleAfterMs: 5 * 60_000,
    });
    assert.strictEqual(facts.get('bw-xxxx')?.stale, undefined);
  });

  test('two C beads naming the same U resolve deterministically to the more recently updated one', () => {
    const facts = joinCityFacts({
      cityIssues: [
        cityBead('ci-old', { updatedAt: '2026-10-14T00:00:00Z', metadata: { [META_BW_ORIGIN]: 'bw-xxxx', [META_WORK_OUTCOME]: 'abandoned' } }),
        cityBead('ci-new', { updatedAt: '2026-10-15T00:00:00Z', metadata: { [META_BW_ORIGIN]: 'bw-xxxx', [META_WORK_OUTCOME]: 'shipped' } }),
      ],
      userReadAt: NOW,
      cityReadAt: NOW,
      staleAfterMs: 60_000,
    });
    assert.strictEqual(facts.get('bw-xxxx')?.facts.outcome, 'shipped');
  });

  test('AC4: the joined row type carries no id field, so a city id can never surface on it', () => {
    // Type-level assertion, not just a runtime example: this fails to compile if `CityFacts` or
    // `CityJoinRow` ever gains an `id` property, which is what would let a city id leak through.
    type HasId<T> = 'id' extends keyof T ? true : false;
    const factsHasId: HasId<CityFacts> = false;
    const rowHasId: HasId<CityJoinRow> = false;
    assert.strictEqual(factsHasId, false);
    assert.strictEqual(rowHasId, false);
  });

  test('AC4: a runtime row for a city bead whose own id differs from the U id never carries that city id anywhere', () => {
    const facts = joinCityFacts({
      cityIssues: [cityBead('ci-should-never-appear')],
      userReadAt: NOW,
      cityReadAt: NOW,
      staleAfterMs: 60_000,
    });
    const row = facts.get('bw-xxxx');
    assert.ok(row);
    assert.deepStrictEqual(Object.keys(row).sort(), ['facts']);
    assert.ok(!JSON.stringify(row).includes('ci-should-never-appear'));
  });
});
