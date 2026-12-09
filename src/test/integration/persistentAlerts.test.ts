import * as assert from 'assert';
import { CapacityReading } from '../../dispatch/capacity';
import { capacityOutlook, DEFAULT_CAPACITY_RESERVE } from '../../dispatch/capacityOutlook';
import { BackupPorts, describeBackupNotice, StoreBackup } from '../../dispatch/storeBackup';
import { capacityWarning } from '../../views/capacityWarning';
import {
  ALERT_GONE_MESSAGE,
  AlertPorts,
  BACKUP_ALERT_KEY,
  BACKUP_CHOOSE_BUTTON,
  BACKUP_STOP_BUTTON,
  backupAlert,
  CAPACITY_ALERT_KEY,
  CAPACITY_OPEN_BUTTON,
  capacityAlert,
  PersistentAlerts,
} from '../../views/persistentAlerts';

/**
 * The two persistent alerts end to end through the real models (bw-cbxp): the real capacity outlook and low-fuel
 * warning, and a real `StoreBackup` whose push is rejected, raised through `PersistentAlerts` onto a scripted window.
 * What VS Code then does with an error notification (keeps it on screen) is the extest scenario's job
 * (scripts/demo/capture-bw-cbxp.ts, `npm run demo:persistent-alert`).
 */
const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
const flush = () => new Promise((r) => setImmediate(r));

function window() {
  const errors: { message: string; buttons: string[]; press: (b: string | undefined) => void }[] = [];
  const infos: string[] = [];
  const ports: AlertPorts = {
    showError: (message, ...buttons) => new Promise((resolve) => void errors.push({ message, buttons, press: resolve })),
    showInfo: (m) => void infos.push(m),
  };
  return { ports, errors, infos };
}

const reading = (windowUsed: number): CapacityReading => ({
  window: { utilization: windowUsed, resetsAt: new Date(NOW + 2.5 * HOUR).toISOString() },
  week: { utilization: 20, resetsAt: new Date(NOW + 3.5 * 24 * HOUR).toISOString() },
  observedAt: new Date(NOW).toISOString(),
  sessionId: 'probe-1',
});
const warningFor = (r: CapacityReading) => capacityWarning(capacityOutlook(r, DEFAULT_CAPACITY_RESERVE, NOW));

suite('Persistent alerts through the real models (bw-cbxp)', () => {
  test('capacity about to run out: an error notification names the limit and when, with an Open Active Beads button', () => {
    const { ports, errors } = window();
    const alerts = new PersistentAlerts(ports);
    const warning = warningFor(reading(60)); // 60% used halfway through the window: on pace to pass 100% before it resets
    assert.ok(warning, 'the fixture is running low');
    alerts.sync(CAPACITY_ALERT_KEY, capacityAlert(warning, false, () => undefined));
    assert.strictEqual(errors.length, 1);
    assert.match(errors[0].message, /^Claude capacity is about to run out\. Window /);
    assert.match(errors[0].message, /runs out ~\d\d:\d\d at this pace; resets \d\d:\d\d/, 'it says when');
    assert.deepStrictEqual(errors[0].buttons, [CAPACITY_OPEN_BUTTON]);
  });

  test('Open Active Beads runs while capacity is still low; no alert when capacity is fine or billing is the API', async () => {
    const { ports, errors } = window();
    const alerts = new PersistentAlerts(ports);
    let opened = 0;
    alerts.sync(CAPACITY_ALERT_KEY, capacityAlert(warningFor(reading(90)), false, () => void opened++));
    errors[0].press(CAPACITY_OPEN_BUTTON);
    await flush();
    assert.strictEqual(opened, 1);
    assert.strictEqual(capacityAlert(warningFor(reading(40)), false, () => undefined), undefined, 'on pace for 80%: not running out');
    assert.strictEqual(capacityAlert(warningFor(reading(90)), true, () => undefined), undefined, 'API billing has no plan capacity');
  });

  test('a rejected backup push pauses it: an error notification with Choose another destination and Stop backing up', async () => {
    const ports: BackupPorts = {
      destination: () => 'file:///dest',
      codeRemote: async () => undefined,
      setRemote: async () => undefined,
      push: async () => ({ kind: 'rejected', message: 'non-fast-forward' }),
      busyReason: () => undefined,
      idle: () => true,
      warnCodeRemote: () => undefined,
      now: () => NOW,
    };
    const backup = new StoreBackup(ports, 0);
    assert.strictEqual((await backup.tick()).kind, 'rejected');
    const { ports: win, errors } = window();
    const alerts = new PersistentAlerts(win);
    const chosen: string[] = [];
    const act = { choose: () => void chosen.push('choose'), stop: () => void chosen.push('stop') };
    const state = backup.getState();
    alerts.sync(BACKUP_ALERT_KEY, backupAlert(describeBackupNotice(state), state.kind === 'paused', act));
    assert.strictEqual(errors.length, 1);
    assert.match(errors[0].message, /^Backup is paused: file:\/\/\/dest holds changes this store did not write/);
    assert.deepStrictEqual(errors[0].buttons, [BACKUP_CHOOSE_BUTTON, BACKUP_STOP_BUTTON]);
    errors[0].press(BACKUP_STOP_BUTTON);
    await flush();
    assert.deepStrictEqual(chosen, ['stop']);
  });

  test('a backup that merely failed (it retries by itself) is not a persistent alert', async () => {
    const failing: BackupPorts = {
      destination: () => 'file:///dest',
      codeRemote: async () => undefined,
      setRemote: async () => undefined,
      push: async () => ({ kind: 'failed', message: 'timeout' }),
      busyReason: () => undefined,
      idle: () => true,
      warnCodeRemote: () => undefined,
      now: () => NOW,
    };
    const backup = new StoreBackup(failing, 0);
    await backup.tick();
    const state = backup.getState();
    assert.ok(describeBackupNotice(state), 'there is a notice');
    assert.strictEqual(backupAlert(describeBackupNotice(state), state.kind === 'paused', { choose: () => undefined, stop: () => undefined }), undefined);
  });

  test('pressing a button after the condition cleared says the problem is gone and does nothing else', async () => {
    const { ports, errors, infos } = window();
    const alerts = new PersistentAlerts(ports);
    let opened = 0;
    alerts.sync(CAPACITY_ALERT_KEY, capacityAlert(warningFor(reading(90)), false, () => void opened++));
    alerts.sync(CAPACITY_ALERT_KEY, capacityAlert(warningFor(reading(10)), false, () => void opened++)); // the window reset
    errors[0].press(CAPACITY_OPEN_BUTTON);
    await flush();
    assert.strictEqual(opened, 0, 'nothing else happened');
    assert.deepStrictEqual(infos, [ALERT_GONE_MESSAGE]);
  });
});
