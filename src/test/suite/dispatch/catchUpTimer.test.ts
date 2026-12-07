import * as assert from 'assert';
import { CatchUpTimer } from '../../../dispatch/catchUpTimer';
import { FakeClock } from '../fakeClock';

/** bw-mjzh.3: the catch-up timer (docs/design/main-authority.md 4.4): a timer and a fake clock, no git (moved from integration/catchUp.test.ts, bw-qcrz). */
suite('catch-up: timer', () => {
  test('catch-up: timer: with live sessions, exactly one catch-up per catchUpMinutes interval; a store change adds none; no live session, none', async () => {
    const clock = new FakeClock();
    let live = true;
    let calls = 0;
    const timer = new CatchUpTimer({ minutes: () => 5, live: () => live, catchUp: async () => void calls++, clock });
    timer.start();

    await clock.advance(4 * 60_000);
    assert.strictEqual(calls, 0, 'not yet');
    timer.storeChanged(); // a store change is not a trigger
    await clock.advance(60_000);
    assert.strictEqual(calls, 1, 'one at the interval');
    await clock.advance(5 * 60_000);
    assert.strictEqual(calls, 2, 'one per interval');

    live = false;
    await clock.advance(15 * 60_000);
    assert.strictEqual(calls, 2, 'no live session: none');

    timer.dispose();
    live = true;
    await clock.advance(15 * 60_000);
    assert.strictEqual(calls, 2, 'disposed: none');
  });

  test('catch-up: timer: 0 minutes is off, and a slow catch-up is never overlapped', async () => {
    const clock = new FakeClock();
    let calls = 0;
    const off = new CatchUpTimer({ minutes: () => 0, live: () => true, catchUp: async () => void calls++, clock });
    off.start();
    await clock.advance(60 * 60_000);
    assert.strictEqual(calls, 0);
    off.dispose();

    let release: () => void = () => undefined;
    let started = 0;
    const slow = new CatchUpTimer({
      minutes: () => 1,
      live: () => true,
      catchUp: () => {
        started++;
        return new Promise<void>((r) => (release = r));
      },
      clock,
    });
    slow.start();
    await clock.advance(3 * 60_000);
    assert.strictEqual(started, 1, 'ticks during a running catch-up are skipped');
    release();
    slow.dispose();
  });
});
