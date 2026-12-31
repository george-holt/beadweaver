// bw-jaqs: a session held before its first turn has written its launch key file and no status file. It reads as
// stopped at start-up in Needs You, not as an ordinary wait.
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { ClaudeSessionReader, STARTUP_GRACE_MS } from '../../../dispatch/claudeSessions';
import { nodeSessionFiles } from '../../../dispatch/claudeSessionFiles';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { StartupWatch } from '../../../dispatch/startupStuck';
import { DispatchStore } from '../../../dispatch/store';
import { activeBeadsNeedsYouRows, newNeedsYou, notificationActions, notificationText, parseNotifyOn, SHOW_SESSION_ACTION } from '../../../views/needsYouModel';
import { bead } from './model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
const SHELL = 111;
const CLAUDE = process.pid; // a pid that is really alive, for the real `isAlive`
const KEY = `${CLAUDE}.${'ab'.repeat(32)}.key`;

suite('A session stopped at start-up (bw-jaqs)', () => {
  let dir: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-startup-'));
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  const running: Issue = bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_session: 'sess-1' }, commentCount: 0 });

  /** The fake sessions folder, holding only the launch key file, written `ageMs` ago. */
  const launched = (ageMs: number, now: number) => {
    const file = path.join(dir, KEY);
    fs.writeFileSync(file, 'secret');
    fs.utimesSync(file, new Date(now - ageMs), new Date(now - ageMs));
  };

  /** The reader, watch and store as extension.ts wires them, over the fake folder. */
  const wire = (now: () => number, parents: () => Promise<ReadonlyMap<number, number>> = async () => new Map([[CLAUDE, 50], [50, SHELL]])) => {
    const reader = new ClaudeSessionReader(nodeSessionFiles(dir), now);
    const watch = new StartupWatch({ unstarted: () => reader.unstarted(), started: () => reader.sessions(), shells: () => new Map([['bw-s', SHELL]]), parents });
    const source = { get: async () => [running], onDidChange: () => ({ dispose: () => undefined }) };
    const sessions = { liveSessions: () => ['bw-s'], terminalSessions: () => ['bw-s'], onDidChange: () => undefined };
    const u = undefined;
    const store = new DispatchStore(source, sessions, () => PREFS, now, reader, u, u, u, u, u, u, u, u, u, u, u, u, u, u, u, u, u, u, u, () => watch.current());
    return { reader, watch, store };
  };

  test('a minute after launch with only the key file, Needs You says it is stopped at start-up and for how long, with Show Session', async () => {
    const t = Date.now();
    launched(5 * 60_000, t);
    const { reader, store } = wire(() => t);
    reader.refresh();
    await store.refresh();
    const model = store.model!;
    assert.deepStrictEqual(model.needsYou, [{ id: 'bw-s', kind: 'session-startup' }]);
    const rows = activeBeadsNeedsYouRows(model);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].description, 'Stopped at start-up · P2 · has not started its first turn (5m)');
    assert.ok(rows[0].contextValue.startsWith('needsyou.session-waiting'), rows[0].contextValue); // the Show Session menus and click
    const raised = newNeedsYou([], model.needsYou, parseNotifyOn(undefined));
    assert.strictEqual(raised.length, 1, 'notified by default');
    assert.strictEqual(notificationText(raised[0], 'title'), 'bw-s is stopped at start-up: it has not started its first turn');
    assert.deepStrictEqual(notificationActions(raised[0]), [SHOW_SESSION_ACTION]);
  });

  test('the setting VS Code reads notifies it by default', () => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf8'));
    const [section] = [manifest.contributes.configuration].flat().filter((s) => s.properties['beadweaver.notifications.notifyOn']);
    const setting = section.properties['beadweaver.notifications.notifyOn'];
    assert.ok(setting.default.includes('session-startup') && setting.items.enum.includes('session-startup'));
  });

  test('inside the first minute it is an ordinary working session', async () => {
    const t = Date.now();
    launched(STARTUP_GRACE_MS - 1000, t);
    const { reader, store } = wire(() => t);
    reader.refresh();
    await store.refresh();
    assert.deepStrictEqual(store.model!.needsYou, []);
  });

  test('once the status file appears it is no longer stopped', async () => {
    const t = Date.now();
    launched(5 * 60_000, t);
    const { reader, store } = wire(() => t);
    reader.refresh();
    await store.refresh();
    fs.writeFileSync(path.join(dir, `${CLAUDE}.json`), JSON.stringify({ pid: CLAUDE, sessionId: 'sess-1', cwd: 'Z:/nowhere', status: 'busy' }));
    reader.refresh();
    await store.refresh();
    assert.deepStrictEqual(store.model!.needsYou, []);
  });

  test('the reader fires when the minute passes and again each minute after, not on every poll', () => {
    let t = Date.now();
    launched(0, t);
    const { reader } = wire(() => t);
    let fired = 0;
    reader.onDidChange(() => fired++);
    reader.refresh();
    assert.strictEqual(fired, 0);
    t += STARTUP_GRACE_MS + 1000;
    reader.refresh();
    reader.refresh();
    assert.strictEqual(fired, 1);
    t += 60_000;
    reader.refresh();
    assert.strictEqual(fired, 2);
  });

  test('a launch outside every bead terminal, or under a session that has started, is nobody\'s; the process table is listed once per launch', async () => {
    const t = Date.now();
    launched(5 * 60_000, t);
    let listed = 0;
    const elsewhere = wire(() => t, async () => (listed++, new Map([[CLAUDE, 7]])));
    elsewhere.reader.refresh();
    assert.deepStrictEqual([...(await elsewhere.watch.current())], []);
    await elsewhere.watch.current();
    assert.strictEqual(listed, 1);
    // A `claude` run by a started session (its status file is under another pid) is that session's child.
    fs.writeFileSync(path.join(dir, `${process.ppid}.json`), JSON.stringify({ pid: process.ppid, sessionId: 'sess-1', cwd: 'Z:/nowhere', status: 'busy' }));
    const nested = wire(() => t, async () => new Map([[CLAUDE, process.ppid], [process.ppid, SHELL]]));
    nested.reader.refresh();
    assert.deepStrictEqual([...(await nested.watch.current())], []);
  });
});
