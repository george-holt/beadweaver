import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { claudeSessionOf, isActiveStatus, relativeAge, rowVisible } from '../../../views/issuesListModel';

const NOW = Date.parse('2026-10-02T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function issue(over: Partial<Issue>): Issue {
  return { id: 'bw-1', title: 't', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

suite('relativeAge', () => {
  test('buckets like the Session Manager: now, minutes, hours, days, weeks, months, years', () => {
    const cases: [number, string][] = [
      [10_000, 'now'],
      [MIN, '1m'],
      [59 * MIN, '59m'],
      [HOUR, '1h'],
      [23 * HOUR, '23h'],
      [DAY, '1d'],
      [6 * DAY, '6d'],
      [7 * DAY, '1w'],
      [29 * DAY, '4w'],
      [30 * DAY, '1mo'],
      [364 * DAY, '12mo'],
      [365 * DAY, '1y'],
    ];
    for (const [ms, want] of cases) {
      assert.strictEqual(relativeAge(ago(ms), NOW), want, `${ms}ms`);
    }
  });

  test('missing or unparsable timestamps give an empty string; a future one reads as now', () => {
    assert.strictEqual(relativeAge(undefined, NOW), '');
    assert.strictEqual(relativeAge('not a date', NOW), '');
    assert.strictEqual(relativeAge(new Date(NOW + DAY).toISOString(), NOW), 'now');
  });
});

suite('isActiveStatus', () => {
  test('in_progress, blocked and hooked are active; the rest are not', () => {
    for (const s of ['in_progress', 'blocked', 'hooked']) {
      assert.strictEqual(isActiveStatus(s), true, s);
    }
    for (const s of ['open', 'deferred', 'pinned', 'closed', 'triage']) {
      assert.strictEqual(isActiveStatus(s), false, s);
    }
  });
});

suite('claudeSessionOf', () => {
  test('returns the session id for a non-closed bead with metadata.claude_session_id', () => {
    assert.strictEqual(claudeSessionOf(issue({ status: 'in_progress', metadata: { claude_session_id: 'abc' } })), 'abc');
    assert.strictEqual(claudeSessionOf(issue({ status: 'open', metadata: { claude_session_id: 'abc' } })), 'abc');
  });

  test('undefined when closed, absent, empty or not a string', () => {
    assert.strictEqual(claudeSessionOf(issue({ status: 'closed', metadata: { claude_session_id: 'abc' } })), undefined);
    assert.strictEqual(claudeSessionOf(issue({})), undefined);
    assert.strictEqual(claudeSessionOf(issue({ metadata: { other: 1 } })), undefined);
    assert.strictEqual(claudeSessionOf(issue({ metadata: { claude_session_id: '' } })), undefined);
    assert.strictEqual(claudeSessionOf(issue({ metadata: { claude_session_id: 42 } })), undefined);
  });
});

suite('rowVisible', () => {
  const none = { search: '', active: false, hiddenStatuses: [] as string[] };
  const row = { text: 'bw-1vx.9 status dot and age', status: 'in_progress' };

  test('no filter shows everything', () => {
    assert.strictEqual(rowVisible(row, none), true);
  });

  test('search is case-insensitive, trimmed, and every word must match', () => {
    assert.strictEqual(rowVisible(row, { ...none, search: '  STATUS dot ' }), true);
    assert.strictEqual(rowVisible(row, { ...none, search: 'status banana' }), false);
    assert.strictEqual(rowVisible(row, { ...none, search: '1vx.9' }), true);
  });

  test('active keeps only active statuses', () => {
    assert.strictEqual(rowVisible(row, { ...none, active: true }), true);
    assert.strictEqual(rowVisible({ ...row, status: 'open' }, { ...none, active: true }), false);
  });

  test('hidden statuses are removed', () => {
    assert.strictEqual(rowVisible(row, { ...none, hiddenStatuses: ['in_progress'] }), false);
    assert.strictEqual(rowVisible(row, { ...none, hiddenStatuses: ['open'] }), true);
  });

  test('a label filter keeps only beads carrying every chosen label; empty shows all (bw-mxvu)', () => {
    const labelled = { ...row, labels: ['design-review', 'ui'] };
    assert.strictEqual(rowVisible(labelled, { ...none, labels: ['design-review'] }), true);
    assert.strictEqual(rowVisible(labelled, { ...none, labels: ['design-review', 'ui'] }), true);
    assert.strictEqual(rowVisible(labelled, { ...none, labels: ['design-review', 'bug'] }), false);
    assert.strictEqual(rowVisible(row, { ...none, labels: ['ui'] }), false, 'a bead with no labels fails any label filter');
    assert.strictEqual(rowVisible(row, { ...none, labels: [] }), true, 'cleared filter: the full list');
  });

  test('filters combine with AND', () => {
    assert.strictEqual(rowVisible(row, { search: 'age', active: true, hiddenStatuses: ['open'] }), true);
    assert.strictEqual(rowVisible(row, { search: 'zzz', active: true, hiddenStatuses: [] }), false);
  });
});
