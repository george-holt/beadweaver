import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { BeadComment } from '../../backend/types';
import { initPreparedStore } from '../preparedStore';
import { BeadEvent, boundReason, EVENT_PREFIX, EventLog, eventsFromComments, formatEvent, parseEvent, REASON_MAX_LENGTH } from '../../dispatch/events';

const AT = '2026-10-11T20:00:00.000Z';

const EVERY_KIND: BeadEvent[] = [
  { kind: 'verb', name: 'merge', prompted: true },
  { kind: 'reconcile', rule: 'verify-lost-session' },
  { kind: 'verify', attempt: 2, passed: false, failed: ['npm test', 'lint'], reason: 'rerun: npm test exit 1' },
  // A state event reads back with a source (bw-aftb.2); one written without it reads as `unknown`, so name it.
  { kind: 'state', to: 'needs-merge', source: 'observed' },
  { kind: 'state', to: 'failed', reason: 'merge queue could not land bw-a: push race exhausted', source: 'observed' },
  { kind: 'state', to: 'needs-input', source: 'reported' },
  { kind: 'state', to: 'merged', source: 'observed' },
  { kind: 'conflict', files: ['a.ts', 'b.ts'] },
  { kind: 'conflict-resolved', files: ['a.ts', 'b.ts'] },
  { kind: 'phase', phase: 'red', ac: 3, behavior: 2, name: 'parses negative durations' },
  { kind: 'step', step: 'verify', edge: 'started' },
  { kind: 'step', step: 'verify', edge: 'ended', outcome: 'passed', detail: '9 passing' },
];

suite('bead events (bw-vayz.1)', () => {
  test('formatEvent is the prefix plus one line of versioned JSON, and parseEvent reads it back', () => {
    for (const event of EVERY_KIND) {
      const text = formatEvent(event, AT);
      assert.ok(text.startsWith(EVENT_PREFIX), text);
      assert.ok(!text.includes('\n'), 'single line');
      const body = JSON.parse(text.slice(EVENT_PREFIX.length));
      assert.strictEqual(body.v, 1);
      assert.strictEqual(body.at, AT);
      assert.strictEqual(body.kind, event.kind);
      assert.deepStrictEqual(parseEvent(text), { ...event, v: 1, at: AT });
    }
  });

  test('parseEvent ignores ordinary comments, malformed JSON, unknown versions and unknown kinds', () => {
    for (const text of ['hello', '', `${EVENT_PREFIX}{nope`, `${EVENT_PREFIX}{"v":2,"at":"${AT}","kind":"verb","name":"x","prompted":true}`, `${EVENT_PREFIX}{"v":1,"at":"${AT}","kind":"bogus"}`, `${EVENT_PREFIX}[1]`]) {
      assert.strictEqual(parseEvent(text), undefined, text);
    }
  });

  test('eventsFromComments keeps only events, in comment order', () => {
    const comments: BeadComment[] = [
      { text: 'a human note' },
      { text: formatEvent(EVERY_KIND[0], AT) },
      { text: `${EVENT_PREFIX}garbage` },
      { text: formatEvent(EVERY_KIND[3], AT) },
    ];
    assert.deepStrictEqual(
      eventsFromComments(comments).map((e) => e.kind),
      ['verb', 'state'],
    );
  });

  test('EventLog.record writes one comment per event', async () => {
    const written: { id: string; text: string }[] = [];
    const log = new EventLog({ addComment: async (id, text) => void written.push({ id, text }) }, { log: () => {}, now: () => Date.parse(AT) });
    await log.record('bw-a', EVERY_KIND[2]);
    assert.strictEqual(written.length, 1);
    assert.strictEqual(written[0].id, 'bw-a');
    assert.deepStrictEqual(parseEvent(written[0].text), { ...EVERY_KIND[2], v: 1, at: AT });
  });

  test('a failing comment writer neither throws nor changes the recorded action, and the failure is logged', async () => {
    const lines: string[] = [];
    const log = new EventLog(
      {
        addComment: async () => {
          throw new Error('bd is down');
        },
      },
      { log: (l) => lines.push(l), now: () => Date.parse(AT) },
    );
    const action = async () => {
      const result = { merged: true };
      await log.record('bw-a', { kind: 'state', to: 'merged' });
      return result;
    };
    assert.deepStrictEqual(await action(), { merged: true });
    assert.strictEqual(lines.length, 1);
    assert.ok(lines[0].includes('bw-a') && lines[0].includes('bd is down'), lines[0]);
  });

  test('bw-vwgq.2: boundReason trims, drops blanks to undefined, and caps long text with an ellipsis', () => {
    assert.strictEqual(boundReason(undefined), undefined);
    assert.strictEqual(boundReason(''), undefined);
    assert.strictEqual(boundReason('   '), undefined);
    assert.strictEqual(boundReason('  rerun failed  '), 'rerun failed');
    const long = 'x'.repeat(REASON_MAX_LENGTH + 50);
    const bounded = boundReason(long);
    assert.strictEqual(bounded?.length, REASON_MAX_LENGTH + 1); // +1 for the ellipsis marker
    assert.ok(bounded?.startsWith('x'.repeat(REASON_MAX_LENGTH)));
  });

  test('bw-vwgq.2: a failed attempt\'s reason stays readable from the event log after a later passing verify overwrites metadata', () => {
    const comments = [
      { text: formatEvent({ kind: 'verify', attempt: 1, passed: false, failed: ['rerun'], reason: 'rerun: npm test exit 1' }, AT) },
      { text: formatEvent({ kind: 'state', to: 'failed' as const, reason: 'rerun: npm test exit 1' }, AT) },
      { text: formatEvent({ kind: 'verify', attempt: 2, passed: true, failed: [] }, '2026-10-11T20:05:00.000Z') },
      { text: formatEvent({ kind: 'state', to: 'needs-merge' as const }, '2026-10-11T20:05:00.000Z') },
    ];
    const events = eventsFromComments(comments);
    const failedAttempt = events.find((e) => e.kind === 'verify' && e.attempt === 1);
    assert.strictEqual((failedAttempt as { reason?: string } | undefined)?.reason, 'rerun: npm test exit 1');
    const failedState = events.find((e) => e.kind === 'state' && e.to === 'failed');
    assert.strictEqual((failedState as { reason?: string } | undefined)?.reason, 'rerun: npm test exit 1');
    // the later, passing attempt carries none -- nothing to explain.
    const passedAttempt = events.find((e) => e.kind === 'verify' && e.attempt === 2);
    assert.strictEqual((passedAttempt as { reason?: string } | undefined)?.reason, undefined);
  });

  // bw-vzhd.14: each comment write is a bd write (~0.5-1 s), and a launch or a merge records a dozen events; awaited,
  // they were most of a launch's time. In the background they no longer hold the action up, each stamped when recorded.
  test('background: record returns before the write, stamped when recorded; flush waits for every write, in order', async () => {
    const written: { id: string; text: string }[] = [];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => (release = r));
    let now = Date.parse(AT);
    const log = new EventLog(
      {
        addComment: async (id, text) => {
          await gate;
          written.push({ id, text });
        },
      },
      { log: () => {}, now: () => now, background: true },
    );
    await log.record('bw-a', { kind: 'state', to: 'merged' });
    now += 60_000;
    await log.record('bw-b', { kind: 'sling' });
    assert.strictEqual(written.length, 0, 'record did not wait for the write');
    release?.();
    await log.flush();
    assert.deepStrictEqual(written.map((w) => w.id), ['bw-a', 'bw-b'], 'written in the order recorded');
    assert.strictEqual(parseEvent(written[0].text)?.at, AT, 'stamped at record time, not write time');
    assert.strictEqual(parseEvent(written[1].text)?.at, new Date(Date.parse(AT) + 60_000).toISOString());
  });

  test('background: a failed write is logged and the writes after it still happen', async () => {
    const lines: string[] = [];
    const written: string[] = [];
    const log = new EventLog(
      {
        addComment: async (id) => {
          if (id === 'bw-a') {
            throw new Error('bd is down');
          }
          written.push(id);
        },
      },
      { log: (l) => lines.push(l), now: () => 0, background: true },
    );
    await log.record('bw-a', { kind: 'sling' });
    await log.record('bw-b', { kind: 'sling' });
    await log.flush();
    assert.deepStrictEqual(written, ['bw-b']);
    assert.strictEqual(lines.length, 1);
    assert.ok(lines[0].includes('bd is down'), lines[0]);
  });

  test('a synchronous throw from the writer is also contained', async () => {
    const lines: string[] = [];
    const log = new EventLog(
      {
        addComment: () => {
          throw new Error('sync boom');
        },
      },
      { log: (l) => lines.push(l), now: () => 0 },
    );
    await log.record('bw-a', { kind: 'state', to: 'failed' });
    assert.strictEqual(lines.length, 1);
  });
});

const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function bdInstalled(): boolean {
  try {
    execFileSync('bd', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

suite('bead events against real bd (bw-vayz.1)', function () {
  this.timeout(120000);
  let dir = '';
  let backend: BdBackend;

  suiteSetup(async function () {
    if (!bdInstalled()) {
      console.log('SKIPPED: bd is not installed, so the real-bd events test cannot run');
      this.skip();
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-events-'));
    const opts = { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
    execFileSync('git', ['init', '-q', '.'], opts);
    initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
    backend = new BdBackend(dir, execBd, async () => ENV);
  });

  suiteTeardown(() => {
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment.
      }
    }
  });

  test('one event of each kind is written as a comment and read back through bd comments --json, parsed by the same module', async () => {
    const bead = await backend.create({ title: 'events', priority: 2, issueType: 'task' });
    const log = new EventLog(backend, { log: (l) => assert.fail(`unexpected failure: ${l}`), now: () => Date.parse(AT) });
    await backend.addComment(bead.id, 'a human note between events');
    for (const event of EVERY_KIND) {
      await log.record(bead.id, event);
    }
    const comments = await backend.comments(bead.id);
    assert.strictEqual(comments.length, EVERY_KIND.length + 1);
    // Every event here carries the same instant, and shared and local events (backend/localEvents.ts) are read back as
    // two runs merged by `at` (events.ts eventsFromComments), so write order is not defined between the runs: compare
    // the same set of events, each in full, not their order.
    const byJson = (a: unknown, b: unknown) => JSON.stringify(a).localeCompare(JSON.stringify(b));
    assert.deepStrictEqual(
      eventsFromComments(comments).sort(byJson),
      EVERY_KIND.map((e) => ({ ...e, v: 1, at: AT })).sort(byJson),
    );
  });
});
