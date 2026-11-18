import * as assert from 'assert';
import { SessionExit, SessionRegistry, TerminalWindow, beadIdOfTerminalName } from '../../../dispatch/sessions';

class FakeTerminal {
  shown = 0;
  hidden = 0;
  sent: string[] = [];
  processId: PromiseLike<number | undefined>;
  constructor(readonly name: string, readonly cwd?: string, pid?: number, readonly hideFromUser?: boolean) {
    this.processId = Promise.resolve(pid);
  }
  show() {
    this.shown++;
  }
  hide() {
    this.hidden++;
  }
  sendText(t: string) {
    this.sent.push(t);
  }
  disposed = 0;
  dispose() {
    this.disposed++;
  }
}

/** A window that already holds `existing` terminals, as after a reload. */
class FakeWindow implements TerminalWindow<FakeTerminal> {
  terminals: FakeTerminal[];
  private closeL: Array<(t: FakeTerminal, exit?: SessionExit) => void> = [];
  private endL: Array<(t: FakeTerminal, exit?: SessionExit) => void> = [];
  constructor(existing: FakeTerminal[] = []) {
    this.terminals = [...existing];
  }
  nextPid: number | undefined;
  create(o: { name: string; cwd?: string; hideFromUser?: boolean }) {
    const t = new FakeTerminal(o.name, o.cwd, this.nextPid, o.hideFromUser);
    this.terminals.push(t);
    return t;
  }
  onDidClose(cb: (t: FakeTerminal, exit?: SessionExit) => void) {
    this.closeL.push(cb);
    return { dispose() {} };
  }
  onDidEndCommand(cb: (t: FakeTerminal, exit?: SessionExit) => void) {
    this.endL.push(cb);
    return { dispose() {} };
  }
  close(t: FakeTerminal, exit?: SessionExit) {
    this.terminals = this.terminals.filter((x) => x !== t);
    this.closeL.forEach((f) => f(t, exit));
  }
  endCommand(t: FakeTerminal, exit?: SessionExit) {
    this.endL.forEach((f) => f(t, exit));
  }
}

/** The shell pids recorded at open(), as workspaceState keeps them across a reload. */
function pidStore(initial: Record<string, number> = {}) {
  const m = new Map(Object.entries(initial));
  return { m, get: (id: string) => m.get(id), set: (id: string, pid: number | undefined) => void (pid === undefined ? m.delete(id) : m.set(id, pid)) };
}

function make(w: FakeWindow, pids = pidStore()) {
  const ended: string[] = [];
  let changes = 0;
  const r = new SessionRegistry(w, () => '/repo', pids);
  r.onSessionEnded((id) => ended.push(id));
  r.onDidChange(() => changes++);
  return { r, ended, changes: () => changes };
}

suite('SessionRegistry', () => {
  suite('exit status of a session end (bw-anmf)', () => {
    function exits() {
      const w = new FakeWindow();
      const r = new SessionRegistry(w, () => '/repo', pidStore());
      const seen: Array<SessionExit | undefined> = [];
      r.onSessionEnded((_id, exit) => seen.push(exit));
      r.open('bw-a', 'c');
      return { w, seen };
    }

    test('a command that ends with a non-zero code reports it', () => {
      const { w, seen } = exits();
      w.endCommand(w.terminals[0], { code: 1, log: '/s/bw-a.log' });
      assert.deepStrictEqual(seen, [{ code: 1, log: '/s/bw-a.log' }]);
    });

    test('a command that ends with code 0 reports 0, not none', () => {
      const { w, seen } = exits();
      w.endCommand(w.terminals[0], { code: 0 });
      assert.strictEqual(seen[0]?.code, 0);
    });

    test('a terminal closed with no status from VS Code reports an end with no code', () => {
      const { w, seen } = exits();
      w.close(w.terminals[0], undefined);
      assert.deepStrictEqual(seen, [undefined]);
    });

    test('a terminal closed with an exit status reports its code; a later close after the command end does not replace it', () => {
      const { w, seen } = exits();
      const t = w.terminals[0];
      w.endCommand(t, { code: 3 });
      w.close(t, { code: 0 });
      assert.deepStrictEqual(seen, [{ code: 3 }]);
      const second = exits();
      second.w.close(second.w.terminals[0], { code: 130 });
      assert.deepStrictEqual(second.seen, [{ code: 130 }]);
    });
  });

  test('isLive is true from open until the session ends, false for an unknown bead', () => {
    const w = new FakeWindow();
    const { r } = make(w);
    assert.strictEqual(r.isLive('bw-a'), false);
    r.open('bw-a', 'c');
    assert.strictEqual(r.isLive('bw-a'), true);
    w.endCommand(w.terminals[0]);
    assert.strictEqual(r.isLive('bw-a'), false);
  });

  test('open creates a named terminal in the default cwd, runs the command, and lists the session', () => {
    const w = new FakeWindow();
    const { r, changes } = make(w);
    r.open('bw-a', 'claude x');
    assert.strictEqual(w.terminals[0].name, 'bead bw-a');
    assert.strictEqual(w.terminals[0].cwd, '/repo');
    assert.deepStrictEqual(w.terminals[0].sent, ['claude x']);
    assert.deepStrictEqual(r.liveSessions(), ['bw-a']);
    assert.strictEqual(changes(), 1);
  });

  test('open with a cwd (relaunch into a worktree) uses it instead of the default', () => {
    const w = new FakeWindow();
    make(w).r.open('bw-a', 'c', '/repo/.beads/worktrees/bw-a');
    assert.strictEqual(w.terminals[0].cwd, '/repo/.beads/worktrees/bw-a');
  });

  test('adopt registers existing "bead <id>" terminals only; one with an unrecorded pid is ended (bw-avdy: a quit revives a fresh shell)', async () => {
    const keep = new FakeTerminal('bead bw-x', undefined, 11);
    const w = new FakeWindow([keep, new FakeTerminal('bash'), new FakeTerminal('bead '), new FakeTerminal('bead bw-x extra')]);
    const { r, ended, changes } = make(w);
    assert.deepStrictEqual(await r.adopt(), ['bw-x']);
    assert.deepStrictEqual(r.liveSessions(), []);
    assert.strictEqual(r.isLive('bw-x'), false);
    assert.deepStrictEqual(ended, ['bw-x']);
    assert.strictEqual(changes(), 1);
    assert.strictEqual(r.focus('bw-x'), true);
    assert.strictEqual(keep.shown, 1);
    assert.strictEqual(r.focus('bw-none'), false);
  });

  test('adopt keeps a terminal live when its shell pid is the one recorded at open (bw-avdy: reload keeps the same process)', async () => {
    const w = new FakeWindow([new FakeTerminal('bead bw-x', undefined, 11), new FakeTerminal('bead bw-y', undefined, 99)]);
    const { r, ended } = make(w, pidStore({ 'bw-x': 11, 'bw-y': 12 }));
    await r.adopt();
    assert.deepStrictEqual(r.liveSessions(), ['bw-x']);
    assert.deepStrictEqual(ended, ['bw-y'], 'a different pid is a revived shell, not the session');
  });

  test('open records the terminal shell pid so a later adopt can recognise it', async () => {
    const pids = pidStore();
    const w = new FakeWindow();
    const { r } = make(w, pids);
    w.nextPid = 7;
    r.open('bw-a', 'c');
    await w.terminals[0].processId;
    assert.strictEqual(pids.get('bw-a'), 7);
  });

  test('closing a terminal ends the session once and updates the list', () => {
    const w = new FakeWindow();
    const { r, ended, changes } = make(w);
    r.open('bw-a', 'c');
    w.endCommand(w.terminals[0]);
    w.close(w.terminals[0]);
    assert.deepStrictEqual(ended, ['bw-a']);
    assert.deepStrictEqual(r.liveSessions(), []);
    assert.strictEqual(r.focus('bw-a'), false);
    assert.strictEqual(changes(), 3); // open, command end, close: each changes the live list or the terminal set
  });

  test('a finished command is no longer live, but the terminal can still be focused', () => {
    const w = new FakeWindow();
    const { r, ended } = make(w);
    r.open('bw-a', 'c');
    w.endCommand(w.terminals[0]);
    assert.deepStrictEqual(ended, ['bw-a']);
    assert.deepStrictEqual(r.liveSessions(), []);
    assert.strictEqual(r.focus('bw-a'), true);
  });

  test('closing an adopted terminal reports session-ended', async () => {
    const t = new FakeTerminal('bead bw-x', undefined, 5);
    const w = new FakeWindow([t]);
    const { r, ended } = make(w, pidStore({ 'bw-x': 5 }));
    await r.adopt();
    assert.deepStrictEqual(r.liveSessions(), ['bw-x']);
    w.close(t);
    assert.deepStrictEqual(ended, ['bw-x']);
    assert.deepStrictEqual(r.liveSessions(), []);
  });

  test('reopening a bead replaces the old terminal; closing the old one does not end the new session', () => {
    const w = new FakeWindow();
    const { r, ended } = make(w);
    r.open('bw-a', 'c');
    const old = w.terminals[0];
    r.open('bw-a', 'c');
    assert.strictEqual(old.disposed, 1, 'the replaced terminal is closed (bw-eptd.2: one session per bead)');
    w.close(old);
    assert.deepStrictEqual(ended, []);
    assert.deepStrictEqual(r.liveSessions(), ['bw-a']);
  });
});

suite('SessionRegistry hidden sessions (bw-eptd.2)', () => {
  test('AC1: open creates the bead terminal with hideFromUser and never shows it', () => {
    const w = new FakeWindow();
    const { r } = make(w);
    r.open('bw-a', 'claude x', '/wt');
    assert.strictEqual(w.terminals[0].name, 'bead bw-a');
    assert.strictEqual(w.terminals[0].hideFromUser, true);
    assert.strictEqual(w.terminals[0].shown, 0);
    assert.deepStrictEqual(w.terminals[0].sent, ['claude x'], 'the session still runs');
    assert.strictEqual(r.isLive('bw-a'), true);
  });

  test('AC1: show reveals the live terminal and hide puts it away again; both keep it live', () => {
    const w = new FakeWindow();
    const { r } = make(w);
    r.open('bw-a', 'claude x');
    assert.strictEqual(r.show('bw-a'), true);
    assert.strictEqual(w.terminals[0].shown, 1);
    assert.strictEqual(r.hide('bw-a'), true);
    assert.strictEqual(w.terminals[0].hidden, 1);
    assert.strictEqual(r.isLive('bw-a'), true);
    assert.strictEqual(w.terminals[0].disposed, 0);
  });

  test('show and hide are false for a bead with no live session (unknown, or its session ended)', () => {
    const w = new FakeWindow();
    const { r } = make(w);
    assert.strictEqual(r.show('bw-none'), false);
    assert.strictEqual(r.hide('bw-none'), false);
    r.open('bw-a', 'c');
    w.endCommand(w.terminals[0]);
    assert.strictEqual(r.show('bw-a'), false);
    assert.strictEqual(r.hide('bw-a'), false);
    assert.strictEqual(w.terminals[0].shown, 0);
  });
});

suite('SessionRegistry session control (bw-smgt.4): terminal sessions', () => {
  test('list reports a terminal session as attachable', async () => {
    const w = new FakeWindow();
    const { r } = make(w);
    r.open('bw-a', 'claude x');
    assert.deepStrictEqual(await r.list(), [{ beadId: 'bw-a', attachable: true }]);
  });

  test('attach focuses the terminal, same as focus', async () => {
    const w = new FakeWindow();
    const { r } = make(w);
    r.open('bw-a', 'claude x'); // open() opens it hidden (bw-eptd.2)
    assert.deepStrictEqual(await r.attach('bw-a'), { attached: true });
    assert.strictEqual(w.terminals[0].shown, 1);
  });

  test('attach refuses an unknown bead as no-session', async () => {
    const { r } = make(new FakeWindow());
    assert.deepStrictEqual(await r.attach('bw-none'), { attached: false, reason: 'no-session', message: 'bw-none has no live session to attach to' });
  });

  test('message types the text into the live terminal', async () => {
    const w = new FakeWindow();
    const { r } = make(w);
    r.open('bw-a', 'claude x');
    assert.deepStrictEqual(await r.message('bw-a', 'hello'), { sent: true });
    assert.deepStrictEqual(w.terminals[0].sent, ['claude x', 'hello']);
  });

  test('a human reply reaches the session unchanged: its question mark and apostrophes survive (bw-gevr, bw-utte AC1)', async () => {
    // bw-gevr: the reply went through inert() and arrived as "this doesn t seem ... what are our options", no longer a question.
    const w = new FakeWindow();
    const { r } = make(w);
    r.open('bw-a', 'claude x');
    const reply = "this doesn't seem like the right solution here. what are our options?";
    assert.deepStrictEqual(await r.message('bw-a', reply), { sent: true });
    assert.deepStrictEqual(w.terminals[0].sent, ['claude x', reply]);
  });

  test('message refuses an unknown bead as no-session', async () => {
    const { r } = make(new FakeWindow());
    assert.deepStrictEqual(await r.message('bw-none', 'hi'), { sent: false, reason: 'no-session', message: 'bw-none has no live session to message' });
  });

  test('stop disposes the terminal, ends the session once, and drops it from list', async () => {
    const w = new FakeWindow();
    const { r, ended } = make(w);
    r.open('bw-a', 'claude x');
    assert.deepStrictEqual(await r.stop('bw-a'), { stopped: true });
    assert.strictEqual(w.terminals[0].disposed, 1);
    assert.deepStrictEqual(ended, ['bw-a']);
    assert.deepStrictEqual(await r.list(), []);
  });

  test('stop refuses a bead with no live session', async () => {
    const { r } = make(new FakeWindow());
    assert.deepStrictEqual(await r.stop('bw-none'), { stopped: false, reason: 'no-session', message: 'bw-none has no live session to stop' });
  });

  test('stop (bw-vbvr) reports the end with reason "stopped"; a real terminal close reports no reason', async () => {
    const w = new FakeWindow();
    const { r } = make(w);
    const reasons: Array<[string, unknown]> = [];
    r.onSessionEnded((id, exit, reason) => reasons.push([id, reason]));
    r.open('bw-a', 'claude x');
    await r.stop('bw-a');
    r.open('bw-b', 'claude x');
    w.close(w.terminals[1]);
    assert.deepStrictEqual(reasons, [['bw-a', 'stopped'], ['bw-b', undefined]]);
  });
});

suite('SessionRegistry handoff (bw-zfkb.3, bw-eptd.2)', () => {
  const T0 = '2026-10-10T10:00:00.000Z';
  const LATER = '2026-10-10T10:05:00.000Z';
  const LATER_STILL = '2026-10-10T10:20:00.000Z';
  const EARLIER = '2026-10-10T09:00:00.000Z';

  test('AC2: a handoff_at newer than the launch stamp is reported once, sends no /exit, and leaves the session live', async () => {
    const w = new FakeWindow();
    const { r, ended } = make(w);
    r.open('bw-a', 'claude x');
    assert.strictEqual(r.handoffWritten('bw-a', LATER, T0), true);
    assert.strictEqual(r.handoffWritten('bw-a', LATER, T0), false, 'the same handoff is reported once');
    assert.deepStrictEqual(ended, [], 'the session did not end');
    assert.strictEqual(r.isLive('bw-a'), true);
    assert.deepStrictEqual(w.terminals[0].sent, ['claude x'], 'no /exit');
    await new Promise((res) => setTimeout(res, 20));
    assert.strictEqual(w.terminals[0].disposed, 0, 'the terminal is not closed');
    assert.strictEqual(r.handoffWritten('bw-a', LATER_STILL, T0), true, 'a later handoff from the same live session is reported too');
  });

  test('AC2: stop (the merge queue landing it, or Set aside) closes the kept session, reported as stopped', async () => {
    const w = new FakeWindow();
    const { r } = make(w);
    const reasons: unknown[] = [];
    r.onSessionEnded((id, exit, reason) => reasons.push(reason));
    r.open('bw-a', 'claude x');
    r.handoffWritten('bw-a', LATER, T0);
    assert.deepStrictEqual(await r.stop('bw-a'), { stopped: true });
    assert.strictEqual(w.terminals[0].disposed, 1);
    assert.deepStrictEqual(reasons, ['stopped']);
    assert.strictEqual(r.isLive('bw-a'), false);
  });

  test('a stale handoff_at from an earlier attempt does not end the session', () => {
    const w = new FakeWindow();
    const { r, ended } = make(w);
    r.open('bw-a', 'claude x');
    assert.strictEqual(r.handoffWritten('bw-a', EARLIER, T0), false);
    assert.strictEqual(r.handoffWritten('bw-a', undefined, T0), false);
    assert.strictEqual(r.handoffWritten('bw-a', LATER, undefined), false);
    assert.deepStrictEqual(ended, []);
    assert.strictEqual(r.isLive('bw-a'), true);
    assert.deepStrictEqual(w.terminals[0].sent, ['claude x']);
  });

  test('a bead with no terminal session (background process, unknown bead) is not touched', () => {
    const { r, ended } = make(new FakeWindow());
    assert.strictEqual(r.handoffWritten('bw-none', LATER, T0), false);
    assert.deepStrictEqual(ended, []);
  });

  test('a terminal closed by the user still ends the session once', () => {
    const w = new FakeWindow();
    const { r, ended } = make(w);
    r.open('bw-a', 'claude x');
    w.close(w.terminals[0]);
    assert.deepStrictEqual(ended, ['bw-a']);
    assert.strictEqual(r.handoffWritten('bw-a', LATER, T0), false);
    assert.deepStrictEqual(ended, ['bw-a']);
  });
});
