import * as assert from 'assert';
import {
  attributeSessions,
  ClaudeSession,
  ClaudeSessionReader,
  parseSessionFile,
  SessionFiles,
} from '../../../dispatch/claudeSessions';
import { bead } from './model/fixture';

/** The shape observed in ~/.claude/sessions/<pid>.json (Claude Code 2.1.287), trimmed to what matters. */
const file = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ pid: 45220, sessionId: 's-1', cwd: '~\\source\\beadweaver', status: 'idle', updatedAt: 1, version: '2.1.287', ...over });

suite('parseSessionFile', () => {
  test('reads pid, sessionId, cwd and status', () => {
    assert.deepStrictEqual(parseSessionFile(file({ status: 'busy' })), {
      pid: 45220,
      sessionId: 's-1',
      cwd: '~\\source\\beadweaver',
      status: 'busy',
    });
  });

  test('a missing or unrecognised status is a live session that is not working', () => {
    const { status: _omit, ...noStatus } = JSON.parse(file());
    assert.strictEqual(parseSessionFile(JSON.stringify(noStatus))?.status, undefined);
    assert.strictEqual(parseSessionFile(file({ status: 'brand-new' }))?.status, undefined);
  });

  test('an unknown shape is undefined, never a throw', () => {
    for (const text of ['', 'not json', '[]', 'null', file({ pid: 'x' }), file({ sessionId: 7 }), file({ cwd: undefined })]) {
      assert.strictEqual(parseSessionFile(text), undefined, text);
    }
  });
});

class FakeFiles implements SessionFiles {
  files: Array<{ name: string; text: string }> = [];
  alive = new Set<number>([45220]);
  fail = false;
  read() {
    if (this.fail) {
      throw new Error('ENOENT');
    }
    return this.files;
  }
  isAlive(pid: number) {
    return this.alive.has(pid);
  }
}

suite('ClaudeSessionReader', () => {
  test('lists parsed sessions whose pid is alive, skipping dead pids, non-json names and unparseable files', () => {
    const f = new FakeFiles();
    f.alive.add(7);
    f.files = [
      { name: '45220.json', text: file() },
      { name: '9.json', text: file({ pid: 9, sessionId: 'dead' }) },
      { name: '7.json', text: file({ pid: 7, sessionId: 's-7', status: 'busy' }) },
      { name: '45220.abc.key', text: 'secret' },
      { name: '8.json', text: 'garbage' },
    ];
    const r = new ClaudeSessionReader(f);
    r.refresh();
    assert.deepStrictEqual(r.sessions().map((s) => s.sessionId).sort(), ['s-1', 's-7']);
  });

  test('an unreadable directory is no sessions, not an error', () => {
    const f = new FakeFiles();
    f.fail = true;
    const r = new ClaudeSessionReader(f);
    r.refresh();
    assert.deepStrictEqual(r.sessions(), []);
  });

  test('fires onDidChange only when the live set or a status changes', () => {
    const f = new FakeFiles();
    f.files = [{ name: '45220.json', text: file() }];
    const r = new ClaudeSessionReader(f);
    let n = 0;
    r.onDidChange(() => n++);
    r.refresh();
    assert.strictEqual(n, 1);
    r.refresh();
    assert.strictEqual(n, 1, 'same content');
    f.files = [{ name: '45220.json', text: file({ status: 'busy', updatedAt: 2 }) }];
    r.refresh();
    assert.strictEqual(n, 2, 'status flipped');
    f.alive.clear();
    r.refresh();
    assert.strictEqual(n, 3, 'process died');
  });
});

suite('attributeSessions', () => {
  const session = (over: Partial<ClaudeSession>): ClaudeSession => ({ pid: 1, sessionId: 's', cwd: 'c:\\elsewhere', status: 'idle', ...over });

  test('matches a session to the bead whose claude_session_id it carries, and marks busy ones working', () => {
    const issues = [bead('bw-a', { status: 'in_progress', metadata: { claude_session_id: 's-a' } }), bead('bw-b', { status: 'in_progress', metadata: { claude_session_id: 's-b' } })];
    const r = attributeSessions([session({ sessionId: 's-a', status: 'busy' }), session({ sessionId: 's-b' })], issues);
    assert.deepStrictEqual([...r.live].sort(), ['bw-a', 'bw-b']);
    assert.deepStrictEqual([...r.working], ['bw-a']);
  });

  test('bw-ktkn AC1: a live session reading shell (a background shell it will be woken by) is working, not waiting or stopped', () => {
    const issues = [bead('bw-sh', { status: 'in_progress', metadata: { claude_session_id: 's-sh' } })];
    const r = attributeSessions([session({ sessionId: 's-sh', status: 'shell' })], issues, { now: 1 });
    assert.deepStrictEqual([...r.live], ['bw-sh']);
    assert.deepStrictEqual([...r.working], ['bw-sh']);
    assert.deepStrictEqual([...r.waiting], []);
    assert.deepStrictEqual([...r.stopped], []);
  });

  test('bw-tagp AC1: a waiting session whose transcript ends on a request with no reply is stopped (dead turn), not waiting', () => {
    const issues = [bead('bw-d', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_session: 's-d' } })];
    const r = attributeSessions([session({ sessionId: 's-d', status: 'waiting' })], issues, { now: 1 }, () => false);
    assert.deepStrictEqual([...r.waiting], []);
    assert.deepStrictEqual([...r.stopped], ['bw-d']);
    assert.deepStrictEqual([...r.deadTurn], ['bw-d']);
  });

  test('bw-tagp AC2: a waiting session whose last turn is the assistant\'s (or unreadable) is still waiting', () => {
    const issues = [bead('bw-q', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_session: 's-q' } })];
    for (const asked of [true, undefined]) {
      const r = attributeSessions([session({ sessionId: 's-q', status: 'waiting' })], issues, { now: 1 }, () => asked);
      assert.deepStrictEqual([...r.waiting], ['bw-q'], String(asked));
      assert.deepStrictEqual([...r.stopped, ...r.deadTurn], []);
    }
  });

  test('bw-ptue: a session with a question or permission prompt open is waiting though its transcript does not hold the call yet', () => {
    const issues = [bead('bw-p', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_session: 's-p' } })];
    for (const waitingFor of ['input needed', 'permission prompt', 'sandbox request', 'worker request']) {
      const file = parseSessionFile(JSON.stringify({ pid: 1, sessionId: 's-p', cwd: '/w', status: 'waiting', waitingFor }));
      const r = attributeSessions([file!], issues, { now: 1 }, () => false);
      assert.deepStrictEqual([...r.waiting], ['bw-p'], waitingFor);
      assert.deepStrictEqual([...r.stopped, ...r.deadTurn], [], waitingFor);
    }
    // A dialog that is no question to the user's answer keeps the transcript's verdict (bw-tagp).
    const other = attributeSessions([session({ sessionId: 's-p', status: 'waiting', waitingFor: 'dialog open' })], issues, { now: 1 }, () => false);
    assert.deepStrictEqual([...other.deadTurn], ['bw-p']);
  });

  test('matches by cwd to git_worktree_path, ignoring case, slash direction and a trailing slash', () => {
    const issues = [bead('bw-w', { status: 'in_progress', metadata: { git_worktree_path: '~/source/beadweaver/.beads/worktrees/bw-w' } })];
    const r = attributeSessions([session({ cwd: '~\\source\\beadweaver\\.beads\\worktrees\\bw-w\\', status: 'waiting' })], issues);
    assert.deepStrictEqual([...r.live], ['bw-w']);
    assert.deepStrictEqual([...r.working], [], 'waiting is not working');
  });

  test('bw-mzcx: shown is the beads whose dispatch_session a live session is running, wherever it was opened', () => {
    const issues = [
      bead('bw-t', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { dispatch_session: 's-t' } }),
      bead('bw-v', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { dispatch_session: ' s-v ' } }),
      bead('bw-n', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { dispatch_session: 's-n', git_worktree_path: 'c:/wt/bw-n' } }),
      bead('bw-c', { status: 'closed', metadata: { dispatch_session: 's-c' } }),
    ];
    // A terminal (`cli`) and a VS Code Claude window (`claude-vscode`) look the same here: a live file with the session id.
    const r = attributeSessions([session({ sessionId: 's-t' }), session({ sessionId: 's-v' }), session({ sessionId: 'other', cwd: 'c:\\wt\\bw-n' }), session({ sessionId: 's-c' })], issues);
    assert.deepStrictEqual([...r.shown].sort(), ['bw-t', 'bw-v']);
    assert.ok(r.live.has('bw-n'), 'a different session in its worktree is live there');
    assert.ok(!r.shown.has('bw-n'), 'but it is not the bead’s own session, so Connect would not duplicate it');
  });

  test('bw-eptd.6: a session matching only a bead\'s dispatch_session (a manual /bead session after its Submit, its cwd elsewhere) is live there', () => {
    const issues = [bead('bw-m', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_session: 's-m', git_worktree_path: 'c:/wt/bw-m' } })];
    const r = attributeSessions([session({ sessionId: 's-m', cwd: '~\\source\\beadweaver', status: 'waiting' })], issues);
    assert.deepStrictEqual([...r.live], ['bw-m']);
    assert.deepStrictEqual([...r.waiting], ['bw-m']);
    assert.deepStrictEqual([...r.shown], ['bw-m']);
  });

  test('a session that matches no bead, or only a closed one, attributes nothing', () => {
    const issues = [bead('bw-c', { status: 'closed', metadata: { claude_session_id: 's-c' } })];
    const r = attributeSessions([session({ sessionId: 's-c' }), session({ sessionId: 'nobody' })], issues);
    assert.strictEqual(r.live.size, 0);
  });
});

suite('A session that stopped (bw-dxyw)', () => {
  const one = (over: Partial<ClaudeSession>): ClaudeSession => ({ pid: 1, sessionId: 's', cwd: 'c:\elsewhere', status: 'idle', ...over });
  const issues = [bead('bw-i', { status: 'in_progress', metadata: { claude_session_id: 's-i' } })];

  test('the reader stamps idleSince at the first idle read, keeps it while idle, and drops it when the session works again', () => {
    const f = new FakeFiles();
    let t = 1000;
    const r = new ClaudeSessionReader(f, () => t);
    f.files = [{ name: '45220.json', text: file({ status: 'idle' }) }];
    r.refresh();
    assert.strictEqual(r.sessions()[0].idleSince, 1000);
    t = 5000;
    r.refresh();
    assert.strictEqual(r.sessions()[0].idleSince, 1000, 'still the same unbroken idle run');
    f.files = [{ name: '45220.json', text: file({ status: 'busy', updatedAt: 2 }) }];
    r.refresh();
    assert.strictEqual(r.sessions()[0].idleSince, undefined, 'busy is not idle');
    t = 9000;
    f.files = [{ name: '45220.json', text: file({ status: 'idle', updatedAt: 3 }) }];
    r.refresh();
    assert.strictEqual(r.sessions()[0].idleSince, 9000, 'a new run starts a new clock');
  });

  test('AC3: idle shorter than the grace period is not stopped, and reports how long is left; at the grace it is', () => {
    const s = one({ sessionId: 's-i', idleSince: 1000 });
    const early = attributeSessions([s], issues, { now: 1000 + 10_000, graceMs: 30_000 });
    assert.deepStrictEqual([...early.stopped], [], 'between two turns: no flicker');
    assert.strictEqual(early.idleLeftMs, 20_000);
    const late = attributeSessions([s], issues, { now: 1000 + 30_000, graceMs: 30_000 });
    assert.deepStrictEqual([...late.stopped], ['bw-i']);
    assert.ok(late.live.has('bw-i'));
  });

  test('busy, waiting and idle-without-a-clock sessions are never stopped; without a clock argument nothing is', () => {
    const now = 10_000_000;
    for (const s of [one({ sessionId: 's-i', status: 'busy', idleSince: 1 }), one({ sessionId: 's-i', status: 'waiting', idleSince: 1 }), one({ sessionId: 's-i' })]) {
      assert.deepStrictEqual([...attributeSessions([s], issues, { now }).stopped], [], String(s.status));
    }
    assert.deepStrictEqual([...attributeSessions([one({ sessionId: 's-i', idleSince: 1 })], issues).stopped], []);
  });
});
