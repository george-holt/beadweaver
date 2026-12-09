import * as assert from 'assert';
import { ALERT_GONE_MESSAGE, Alert, AlertPorts, PersistentAlerts } from '../../../views/persistentAlerts';

/** A scripted window: each error notification is a promise the test settles with the button pressed (or undefined for a dismissal). */
function fakePorts() {
  const errors: { message: string; buttons: string[]; press: (button: string | undefined) => void }[] = [];
  const infos: string[] = [];
  const ports: AlertPorts = {
    showError: (message, ...buttons) =>
      new Promise((resolve) => {
        errors.push({ message, buttons, press: resolve });
      }),
    showInfo: (message) => void infos.push(message),
  };
  return { ports, errors, infos };
}

const flush = () => new Promise((r) => setImmediate(r));

function alertOf(acted: string[], message = 'Something is wrong'): Alert {
  return { message, buttons: ['Fix it', 'Drop it'], act: (b) => void acted.push(b) };
}

suite('PersistentAlerts: raised once per occurrence (bw-cbxp)', () => {
  test('a condition that holds raises one error notification with its message and buttons', () => {
    const { ports, errors } = fakePorts();
    const alerts = new PersistentAlerts(ports);
    alerts.sync('k', alertOf([]));
    assert.strictEqual(errors.length, 1);
    assert.strictEqual(errors[0].message, 'Something is wrong');
    assert.deepStrictEqual(errors[0].buttons, ['Fix it', 'Drop it']);
  });

  test('syncing again while the condition holds raises nothing more, dismissed or not', async () => {
    const { ports, errors } = fakePorts();
    const alerts = new PersistentAlerts(ports);
    alerts.sync('k', alertOf([]));
    alerts.sync('k', alertOf([]));
    assert.strictEqual(errors.length, 1, 'not raised twice while showing');
    errors[0].press(undefined);
    await flush();
    alerts.sync('k', alertOf([]));
    assert.strictEqual(errors.length, 1, 'a dismissed alert is not raised again while the condition holds');
  });

  test('it is raised again only after the condition clears and returns', () => {
    const { ports, errors } = fakePorts();
    const alerts = new PersistentAlerts(ports);
    alerts.sync('k', alertOf([]));
    alerts.sync('k', undefined);
    assert.strictEqual(errors.length, 1, 'clearing raises nothing');
    alerts.sync('k', alertOf([]));
    assert.strictEqual(errors.length, 2);
  });

  test('keys are independent', () => {
    const { ports, errors } = fakePorts();
    const alerts = new PersistentAlerts(ports);
    alerts.sync('a', alertOf([], 'A'));
    alerts.sync('b', alertOf([], 'B'));
    alerts.sync('a', undefined);
    alerts.sync('b', alertOf([], 'B'));
    assert.deepStrictEqual(errors.map((e) => e.message), ['A', 'B']);
  });
});

suite('PersistentAlerts: a button press (bw-cbxp)', () => {
  test('while the condition holds, the button runs the alert’s action', async () => {
    const { ports, errors, infos } = fakePorts();
    const acted: string[] = [];
    const alerts = new PersistentAlerts(ports);
    alerts.sync('k', alertOf(acted));
    errors[0].press('Drop it');
    await flush();
    assert.deepStrictEqual(acted, ['Drop it']);
    assert.deepStrictEqual(infos, []);
  });

  test('after the condition cleared, the user is told it is gone and nothing else happens', async () => {
    const { ports, errors, infos } = fakePorts();
    const acted: string[] = [];
    const alerts = new PersistentAlerts(ports);
    alerts.sync('k', alertOf(acted));
    alerts.sync('k', undefined);
    errors[0].press('Fix it');
    await flush();
    assert.deepStrictEqual(acted, [], 'no action ran');
    assert.deepStrictEqual(infos, [ALERT_GONE_MESSAGE]);
  });

  test('a dismissal does nothing and says nothing', async () => {
    const { ports, errors, infos } = fakePorts();
    const acted: string[] = [];
    const alerts = new PersistentAlerts(ports);
    alerts.sync('k', alertOf(acted));
    alerts.sync('k', undefined);
    errors[0].press(undefined);
    await flush();
    assert.deepStrictEqual(acted, []);
    assert.deepStrictEqual(infos, []);
  });
});
