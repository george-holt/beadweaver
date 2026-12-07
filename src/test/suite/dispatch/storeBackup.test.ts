import * as assert from 'assert';
import { KEEP_SYNCING, MOVE_TO_BACKUP, syncNoticeFor, type SyncNotice } from '../../../backend/syncNotice';
import {
  BackupPorts,
  classifyPushFailure,
  codeRemoteBackupNotice,
  describeBackupNotice,
  isCodeRemote,
  normaliseRemote,
  PushOutcome,
  StoreBackup,
} from '../../../dispatch/storeBackup';

/** bw-egej.8: the backup's states and schedule, with every effect a fake. */
function fakes(over: Partial<BackupPorts> = {}, outcomes: PushOutcome[] = [{ kind: 'pushed' }]): { ports: BackupPorts; log: string[]; clock: { t: number } } {
  const log: string[] = [];
  const clock = { t: 1_000_000 };
  const queue = [...outcomes];
  const ports: BackupPorts = {
    destination: () => 'file:///dest',
    codeRemote: async () => 'https://github.com/o/r.git',
    setRemote: async (url, code) => void log.push(`remote ${url} ${code}`),
    push: async () => {
      log.push('push');
      return queue.length > 1 ? (queue.shift() as PushOutcome) : queue[0];
    },
    busyReason: () => undefined,
    idle: () => true,
    warnCodeRemote: (d) => void log.push(`warn ${d}`),
    now: () => clock.t,
    ...over,
  };
  return { ports, log, clock };
}

suite('store backup (bw-egej.8)', () => {
  test('with no destination nothing runs and the state is off', async () => {
    const { ports, log } = fakes({ destination: () => undefined });
    const b = new StoreBackup(ports, 1000);
    assert.deepStrictEqual(await b.tick(), { kind: 'off' });
    assert.deepStrictEqual(await b.backupNow(), { kind: 'off' });
    assert.deepStrictEqual(log, []);
    assert.strictEqual(describeBackupNotice(b.getState()), undefined);
  });

  test('a scheduled check pushes when due and idle, and waits out the interval after', async () => {
    const { ports, log, clock } = fakes();
    const b = new StoreBackup(ports, 1000);
    assert.strictEqual((await b.tick()).kind, 'pushed');
    assert.deepStrictEqual(await b.tick(), { kind: 'skipped', reason: 'not due yet' });
    clock.t += 1000;
    assert.strictEqual((await b.tick()).kind, 'pushed');
    assert.strictEqual(log.filter((l) => l === 'push').length, 2);
    assert.strictEqual(log.filter((l) => l.startsWith('remote')).length, 1, 'the remote is set once per destination');
  });

  test('a scheduled check does not run under a running session or a merge, but backupNow runs under a session', async () => {
    let idle = false;
    let busy: string | undefined;
    const { ports } = fakes({ idle: () => idle, busyReason: () => busy });
    const b = new StoreBackup(ports, 1000);
    assert.deepStrictEqual(await b.tick(), { kind: 'skipped', reason: 'a session is running' });
    idle = true;
    busy = 'a merge is in progress';
    assert.deepStrictEqual(await b.tick(), { kind: 'skipped', reason: 'a merge is in progress' });
    busy = undefined;
    idle = false;
    assert.strictEqual((await b.backupNow()).kind, 'pushed');
  });

  test('a rejected push pauses: later checks and backupNow push nothing, and the notice says why and offers choices', async () => {
    const { ports, log, clock } = fakes({}, [{ kind: 'rejected', message: 'non-fast-forward' }]);
    const b = new StoreBackup(ports, 0);
    assert.strictEqual((await b.tick()).kind, 'rejected');
    clock.t += 10_000_000;
    assert.deepStrictEqual(await b.tick(), { kind: 'paused' });
    assert.deepStrictEqual(await b.backupNow(), { kind: 'paused' });
    assert.strictEqual(log.filter((l) => l === 'push').length, 1);
    const notice = describeBackupNotice(b.getState());
    assert.ok(notice && /holds changes this store did not write/.test(notice.text) && /never forces/.test(notice.text));
    assert.ok(notice.choices.length >= 2);
  });

  test('a pause belongs to its destination: a new destination is pushed to', async () => {
    let dest = 'file:///one';
    const { ports, log } = fakes({ destination: () => dest }, [{ kind: 'rejected', message: 'x' }, { kind: 'pushed' }]);
    const b = new StoreBackup(ports, 0);
    assert.strictEqual((await b.tick()).kind, 'rejected');
    dest = 'file:///two';
    assert.strictEqual((await b.tick()).kind, 'pushed');
    assert.ok(log.includes('remote file:///two false'));
  });

  test('another failure does not pause: it is noted and the next check retries', async () => {
    const { ports } = fakes({}, [{ kind: 'failed', message: 'unreachable' }, { kind: 'pushed' }]);
    const b = new StoreBackup(ports, 0);
    assert.deepStrictEqual(await b.tick(), { kind: 'failed', message: 'unreachable' });
    assert.ok(/unreachable/.test(describeBackupNotice(b.getState())?.text ?? ''));
    assert.strictEqual((await b.tick()).kind, 'pushed');
    assert.strictEqual(describeBackupNotice(b.getState()), undefined);
  });

  test('a destination that is the code remote warns once and is used', async () => {
    const { ports, log } = fakes({ destination: () => 'git+https://GitHub.com/o/r' });
    const b = new StoreBackup(ports, 0);
    assert.deepStrictEqual(await b.tick(), { kind: 'pushed', codeRemoteWarned: true });
    assert.deepStrictEqual(await b.tick(), { kind: 'pushed', codeRemoteWarned: false });
    assert.strictEqual(log.filter((l) => l.startsWith('warn')).length, 1);
    assert.ok(log.includes('remote git+https://GitHub.com/o/r true'));
  });

  test('bw-uang AC4: the code-remote backup warning is the sync notice itself, with the same two choices, not a second one', async () => {
    const shown: SyncNotice[] = [];
    const { ports } = fakes({ destination: () => 'git+https://GitHub.com/o/r', warnCodeRemote: (d) => void shown.push(codeRemoteBackupNotice(d)) });
    await new StoreBackup(ports, 0).tick();
    assert.strictEqual(shown.length, 1);
    assert.deepStrictEqual(shown[0], syncNoticeFor('git+https://GitHub.com/o/r'));
    assert.deepStrictEqual(shown[0].choices, [MOVE_TO_BACKUP, KEEP_SYNCING]);
  });

  test('remote comparison ignores git+, case, .git and a trailing slash', () => {
    assert.strictEqual(isCodeRemote('git+https://GitHub.com/o/r.git/', 'https://github.com/o/r'), true);
    assert.strictEqual(isCodeRemote('file:///d', undefined), false);
    assert.strictEqual(normaliseRemote('C:\\a\\b'), 'c:/a/b');
  });

  test('Dolt non-fast-forward text is a rejection; other text is a failure', () => {
    assert.strictEqual(classifyPushFailure('! [rejected] main -> main (non-fast-forward)'), 'rejected');
    assert.strictEqual(classifyPushFailure('Error: could not resolve host'), 'failed');
  });
});
