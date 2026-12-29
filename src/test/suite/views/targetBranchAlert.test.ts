import * as assert from 'assert';
import type { Issue } from '../../../backend/types';
import type { ChecksHost, ChecksState } from '../../../dispatch/landChecks';
import { PersistentAlerts, type AlertPorts } from '../../../views/persistentAlerts';
import {
  CHECKS_REREAD_MS,
  MAX_CANCELLED_REREADS,
  OPEN_CHECK_BUTTON,
  OPEN_RED_MAIN_BUTTON,
  redMainAtHead,
  TargetBranchChecks,
  targetBranchAlert,
  targetBranchAlertKey,
} from '../../../views/targetBranchAlert';

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const failed: ChecksState = { state: 'failed', failing: ['build'], cancelled: [], pending: [] };
const passed: ChecksState = { state: 'passed', names: ['build'] };
const act = { openChecks: () => undefined, openBead: () => undefined };

function window() {
  const errors: string[] = [];
  const ports: AlertPorts = { showError: (m) => (errors.push(m), new Promise(() => undefined)), showInfo: () => undefined };
  return { ports, errors };
}

/** The extension's sync step, in miniature: the model's alert for the branch's current health. */
const sync = (alerts: PersistentAlerts, branch: string, checks: ChecksState | undefined) =>
  alerts.sync(targetBranchAlertKey(branch), targetBranchAlert({ branch, head: HEAD, checks, redMain: undefined }, act));

suite('Target branch alert (bw-ycay)', () => {
  test('the alert follows green, then red, then green, then red again: raised once per failure, never while green', () => {
    const { ports, errors } = window();
    const alerts = new PersistentAlerts(ports);
    sync(alerts, 'main', passed);
    assert.strictEqual(errors.length, 0, 'green: no alert');
    sync(alerts, 'main', failed);
    sync(alerts, 'main', failed);
    assert.strictEqual(errors.length, 1, 'red: one alert however often it is re-read');
    assert.strictEqual(errors[0], `GitHub's checks failed on main, the branch Beadweaver merges into. Failed on commit ${'a'.repeat(12)}: build.`);
    sync(alerts, 'main', passed);
    assert.strictEqual(errors.length, 1, 'green again: nothing new');
    sync(alerts, 'main', failed);
    assert.strictEqual(errors.length, 2, 'a later failure raises it again');
  });

  test('checks still running, none reported or unreadable are not failures', () => {
    for (const checks of [{ state: 'pending', pending: ['build'] } as ChecksState, { state: 'none' } as ChecksState, undefined]) {
      assert.strictEqual(targetBranchAlert({ branch: 'main', head: HEAD, checks, redMain: undefined }, act), undefined);
    }
  });

  test('bw-nqnp: a cancelled check with nothing failed raises no alert', () => {
    const { ports, errors } = window();
    const alerts = new PersistentAlerts(ports);
    sync(alerts, 'main', { state: 'cancelled', cancelled: ['latency-bench (macos-latest)'], pending: [] });
    assert.deepStrictEqual(errors, []);
  });

  test('bw-nqnp: with a failure and cancelled checks, the alert names the failed checks and counts the cancelled ones', () => {
    const health = (cancelled: string[]) => ({ branch: 'main', head: HEAD, checks: { state: 'failed', failing: ['build', 'e2e (timed out)'], cancelled, pending: [] } as ChecksState, redMain: undefined });
    const base = `GitHub's checks failed on main, the branch Beadweaver merges into. Failed on commit ${'a'.repeat(12)}: build, e2e (timed out).`;
    assert.strictEqual(targetBranchAlert(health(['bench']), act)?.message, `${base} 1 other check was cancelled.`);
    assert.strictEqual(targetBranchAlert(health(['bench', 'lint']), act)?.message, `${base} 2 other checks were cancelled.`);
  });

  test('bw-nqnp: the Red main source reads in the same plain words, alone and next to a failed check', () => {
    const redMain = { id: 'bw-redx', title: 'Red main: suite x', status: 'open' } as Issue;
    assert.strictEqual(
      targetBranchAlert({ branch: 'main', head: HEAD, checks: undefined, redMain }, act)?.message,
      "Beadweaver's own check failed on main, the branch Beadweaver merges into: Red main: suite x (bw-redx).",
    );
    assert.strictEqual(
      targetBranchAlert({ branch: 'main', head: HEAD, checks: failed, redMain }, act)?.message,
      `GitHub's checks failed on main, the branch Beadweaver merges into. Failed on commit ${'a'.repeat(12)}: build. Beadweaver's own check failed too: Red main: suite x (bw-redx).`,
    );
    // A cancelled check adds nothing to a Red main alert: it is not a failure, so no GitHub sentence and no check button.
    const cancelled = targetBranchAlert({ branch: 'main', head: HEAD, checks: { state: 'cancelled', cancelled: ['bench'], pending: [] }, redMain }, act);
    assert.deepStrictEqual(cancelled?.buttons, [OPEN_RED_MAIN_BUTTON]);
    assert.doesNotMatch(cancelled?.message ?? '', /GitHub|cancelled/);
  });

  test('an open Red main bead at the head raises it, with the bead button; closed or at another commit does not', () => {
    const bead = (over: Partial<Issue> & { metadata?: Record<string, unknown> }): Issue =>
      ({ id: 'bw-redx', title: 'Red main: suite x', status: 'open', metadata: { red_main_test: 'suite x', red_main_commit: HEAD }, ...over }) as Issue;
    assert.strictEqual(redMainAtHead([bead({ status: 'closed' })], HEAD), undefined);
    assert.strictEqual(redMainAtHead([bead({ metadata: { red_main_test: 'x', red_main_commit: OTHER } })], HEAD), undefined);
    const found = redMainAtHead([bead({})], HEAD);
    assert.strictEqual(found?.id, 'bw-redx');
    const opened: string[] = [];
    const alert = targetBranchAlert({ branch: 'main', head: HEAD, checks: undefined, redMain: found }, { openChecks: () => undefined, openBead: (id) => void opened.push(id) });
    assert.deepStrictEqual(alert?.buttons, [OPEN_RED_MAIN_BUTTON]);
    alert?.act(OPEN_RED_MAIN_BUTTON);
    assert.deepStrictEqual(opened, ['bw-redx']);
  });

  test('both sources failing give one alert with both buttons; the check button opens the head', () => {
    const opened: string[] = [];
    const redMain = { id: 'bw-redx', title: 'Red main: x', status: 'open' } as Issue;
    const alert = targetBranchAlert({ branch: 'main', head: HEAD, checks: failed, redMain }, { openChecks: (h) => void opened.push(h), openBead: () => undefined });
    assert.deepStrictEqual(alert?.buttons, [OPEN_CHECK_BUTTON, OPEN_RED_MAIN_BUTTON]);
    alert?.act(OPEN_CHECK_BUTTON);
    assert.deepStrictEqual(opened, [HEAD]);
  });
});

suite('Target branch checks cost nothing while idle (bw-ycay)', () => {
  const host = (states: Array<ChecksState | Error>): ChecksHost & { reads: number } => {
    const h = { reads: 0, read: async () => {
      const next = states[Math.min(h.reads++, states.length - 1)];
      if (next instanceof Error) {
        throw next;
      }
      return next;
    } };
    return h;
  };

  test('a settled head is read once, however many polls follow; a new head is read again', async () => {
    let now = 0;
    const h = host([passed]);
    const checks = new TargetBranchChecks(h, () => now);
    for (let i = 0; i < 50; i++) {
      now += 30_000;
      await checks.read(HEAD);
    }
    assert.strictEqual(h.reads, 1);
    await checks.read(OTHER);
    assert.strictEqual(h.reads, 2);
  });

  test('a running head is re-read only every few minutes until it settles, then never', async () => {
    let now = 0;
    const h = host([{ state: 'pending', pending: ['build'] }, { state: 'pending', pending: ['build'] }, failed]);
    const checks = new TargetBranchChecks(h, () => now);
    await checks.read(HEAD);
    now += CHECKS_REREAD_MS - 1;
    await checks.read(HEAD);
    assert.strictEqual(h.reads, 1, 'too soon');
    now += 1;
    await checks.read(HEAD);
    now += CHECKS_REREAD_MS;
    assert.strictEqual((await checks.read(HEAD))?.state, 'failed');
    for (let i = 0; i < 20; i++) {
      now += CHECKS_REREAD_MS;
      await checks.read(HEAD);
    }
    assert.strictEqual(h.reads, 3);
  });

  test('bw-nqnp: a head whose checks were only cancelled is read again for a rerun, a bounded number of times', async () => {
    let now = 0;
    const cancelled: ChecksState = { state: 'cancelled', cancelled: ['bench'], pending: [] };
    const rerunFails = host([cancelled, cancelled, failed]);
    const checks = new TargetBranchChecks(rerunFails, () => now);
    assert.strictEqual((await checks.read(HEAD))?.state, 'cancelled');
    now += CHECKS_REREAD_MS - 1;
    await checks.read(HEAD);
    assert.strictEqual(rerunFails.reads, 1, 'too soon');
    now += 1;
    await checks.read(HEAD);
    now += CHECKS_REREAD_MS;
    assert.strictEqual((await checks.read(HEAD))?.state, 'failed', 'the rerun failed: the alert has its failure');
    assert.strictEqual(rerunFails.reads, 3);

    now = 0;
    const never = host([cancelled]);
    const idle = new TargetBranchChecks(never, () => now);
    for (let i = 0; i < 200; i++) {
      await idle.read(HEAD);
      now += CHECKS_REREAD_MS;
    }
    assert.strictEqual(never.reads, 1 + MAX_CANCELLED_REREADS, 'nobody reran it: GitHub is not asked forever');
    assert.ok(MAX_CANCELLED_REREADS >= 3 && MAX_CANCELLED_REREADS <= 20);
  });

  test('gh unavailable: no CI result, no error, and not asked again for the same head', async () => {
    const h = host([new Error('gh: not signed in')]);
    const checks = new TargetBranchChecks(h);
    assert.strictEqual(await checks.read(HEAD), undefined);
    assert.strictEqual(await checks.read(HEAD), undefined);
    assert.strictEqual(h.reads, 1);
    assert.strictEqual(await new TargetBranchChecks(undefined).read(HEAD), undefined, 'no host at all (a repo that lands locally)');
  });
});
