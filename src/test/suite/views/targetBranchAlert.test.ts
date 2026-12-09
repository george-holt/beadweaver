import * as assert from 'assert';
import type { Issue } from '../../../backend/types';
import type { ChecksHost, ChecksState } from '../../../dispatch/landChecks';
import { PersistentAlerts, type AlertPorts } from '../../../views/persistentAlerts';
import {
  CHECKS_REREAD_MS,
  OPEN_CHECK_BUTTON,
  OPEN_RED_MAIN_BUTTON,
  redMainAtHead,
  TargetBranchChecks,
  targetBranchAlert,
  targetBranchAlertKey,
} from '../../../views/targetBranchAlert';

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const failed: ChecksState = { state: 'failed', failing: ['build (failure)'], pending: [] };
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
    assert.match(errors[0], /^The merge target main is failing\. GitHub's checks failed on a{12}: build \(failure\)\.$/);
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

  test('gh unavailable: no CI result, no error, and not asked again for the same head', async () => {
    const h = host([new Error('gh: not signed in')]);
    const checks = new TargetBranchChecks(h);
    assert.strictEqual(await checks.read(HEAD), undefined);
    assert.strictEqual(await checks.read(HEAD), undefined);
    assert.strictEqual(h.reads, 1);
    assert.strictEqual(await new TargetBranchChecks(undefined).read(HEAD), undefined, 'no host at all (a repo that lands locally)');
  });
});
