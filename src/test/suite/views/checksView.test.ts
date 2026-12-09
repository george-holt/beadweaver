import * as assert from 'assert';
import { backgroundRunRows, FINISHED_RETENTION_MS, kindLabel, rowDescription } from '../../../views/backgroundRunsModel';
import { findLogLinks } from '../../../views/runLogLinks';
import type { RunRecord } from '../../../dispatch/runRecord';
import * as fs from 'fs';
import * as path from 'path';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const iso = (ms: number): string => new Date(ms).toISOString();

const record = (o: Partial<RunRecord> & { id: string }): RunRecord => ({
  check: 'verify',
  source: 'verify',
  beads: ['bw-aaaa'],
  state: 'failed',
  startedAt: iso(NOW - 120_000),
  endedAt: iso(NOW - 60_000),
  commands: [{ command: 'npm run compile', startedAt: iso(NOW - 120_000), endedAt: iso(NOW - 60_000), exitCode: 2 }],
  log: `/runs/${o.id}.log`,
  ...o,
});

const base = { now: NOW, slots: [], finished: [], redMainTests: new Set<string>(), priority: 'balanced' as const };

suite('checks view (bw-ubrt)', () => {
  test('checks view names: every kind reads as one of the five check names', () => {
    const names: Record<string, string> = {
      verify: 'Build and tests',
      queue: 'Re-check',
      batch: 'Re-check',
      interval: 'Scheduled check',
      cooldown: 'Scheduled check',
      cron: 'Scheduled check',
      condition: 'Scheduled check',
      manual: 'Scheduled check',
      pass: 'Scheduled check',
      shadow: 'Post-merge check',
      'post-merge': 'Post-merge check',
      baseline: 'Main baseline',
    };
    for (const [cls, name] of Object.entries(names)) {
      assert.strictEqual(kindLabel(cls), name, cls);
    }
    for (const cls of [...Object.keys(names), 'culprit']) {
      assert.doesNotMatch(kindLabel(cls), /shadow|interval|full pass|verify|validation|rerun/i, cls);
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8')) as {
      contributes: { views: { beadweaver: Array<{ id: string; name: string }> }; viewsWelcome: Array<{ contents: string }> };
    };
    assert.strictEqual(pkg.contributes.views.beadweaver.find((v) => v.id === 'beadweaver.backgroundRuns')?.name, 'Checks');
    for (const w of pkg.contributes.viewsWelcome) {
      assert.doesNotMatch(w.contents, /shadow|validation|rerun|background/i);
    }
  });

  test('row from a record with no test results: a compile failure is a failed row that opens its log', () => {
    const rows = backgroundRunRows({ ...base, records: [record({ id: 'r1' })] });
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].state, 'failed');
    assert.strictEqual(rows[0].kind, 'Build and tests');
    assert.strictEqual(rows[0].bead, 'bw-aaaa');
    assert.strictEqual(rows[0].logPath, '/runs/r1.log');
    assert.match(rowDescription(rows[0]), /failed in 1m/);
  });

  test('a record that a finished test run covers is one row, with the log attached and the failing tests kept', () => {
    const rows = backgroundRunRows({
      ...base,
      records: [record({ id: 'r2', source: 'queue', check: 'queue', state: 'failed' })],
      finished: [
        { id: 'f', endedAt: NOW - 60_000, tier: 'unit', command: 'npm test', source: 'queue', beads: ['bw-aaaa'], durationMs: 5000, passed: 1, failed: 1, failingTests: ['t'] },
      ],
    });
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].logPath, '/runs/r2.log');
    assert.deepStrictEqual(rows[0].failures, [{ test: 't', status: 'new' }]);
  });

  test('a running record shows as running with its log, and is the same row as its slot', () => {
    const slot = { token: 's', state: 'running' as const, class: 'verify', pid: 1, at: NOW - 30_000, beads: ['bw-aaaa'] };
    const rows = backgroundRunRows({ ...base, slots: [slot], records: [record({ id: 'r3', state: 'running', endedAt: undefined, startedAt: iso(NOW - 25_000) })] });
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].state, 'running');
    assert.strictEqual(rows[0].logPath, '/runs/r3.log');
  });

  test('an old record is not listed', () => {
    const old = record({ id: 'old', endedAt: iso(NOW - FINISHED_RETENTION_MS - 1000) });
    assert.deepStrictEqual(backgroundRunRows({ ...base, records: [old] }), []);
  });

  test('log links resolve to the repo: a path with a line number links, relative to the repo root', () => {
    const exists = (p: string): boolean => p === '/repo/src/a.ts' || p === '/repo/src/b.ts';
    const text = 'error at src/a.ts:12:5 and (src/b.ts:3) but not nope.ts:9 or 12:30:01';
    const links = findLogLinks(text, (p) => (exists(path.posix.join('/repo', p)) ? path.posix.join('/repo', p) : exists(p) ? p : undefined));
    assert.deepStrictEqual(
      links.map((l) => [text.slice(l.start, l.end), l.file, l.line, l.column]),
      [
        ['src/a.ts:12:5', '/repo/src/a.ts', 12, 5],
        ['src/b.ts:3', '/repo/src/b.ts', 3, undefined],
      ],
    );
  });
});
