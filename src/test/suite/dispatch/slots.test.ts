import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { Launcher,SessionTerminals } from '../../../dispatch/launcher';
import { deriveDispatch, DispatchPrefs } from '../../../dispatch/model/dispatch';
import { liveSessionIds, slotsUsed, usesSlot } from '../../../dispatch/slots';
import { WaitQueue } from '../../../dispatch/waitQueue';

/**
 * bw-tugu: the model, launcher, wait queue and reconciler answer "is this bead's session live / does it use a
 * slot" from one input set (the registered, un-ended session terminals) through `dispatch/slots.ts`. A Claude
 * session file that says ended must not free a terminal's slot, and a file with no terminal must not take one.
 */

const bead = (id: string, over: Partial<Issue> = {}): Issue => ({
  id,
  title: id,
  status: 'in_progress',
  priority: 1,
  issueType: 'task',
  acceptanceCriteria: 'It works.',
  labels: [],
  dependencies: [],
  metadata: {},
  ...over,
});

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 1, gateLabels: [], staleAfterDays: 5 };
const NOW = Date.parse('2026-11-03T00:00:00Z');

/** A held-by-terminal bead: no running label (a handoff cleared it), but its session terminal is still open. */
const idleWithTerminal = () => bead('bw-term', { labels: ['dispatch-needs-merge'] });

/** What each of the four callers says about `issues` given the same terminals and session files. */
async function answers(issues: Issue[], terminals: string[], fileLive: string[]) {
  const term = new Set(terminals);
  // Wait queue: a queued bead starts only if a slot is free under cap 1.
  const queued = bead('bw-q', { labels: ['dispatch-queued'], metadata: { dispatch_wait_reason: 'sessions' } });
  const started: string[] = [];
  const queue = new WaitQueue({
    launcher: { startQueued: async (id: string) => (started.push(id), { started: true as const }) },
    maxSessions: () => 1,
    liveSessions: () => term,
  });
  await queue.process([...issues, queued]);
  // Model: the item's usesSlot.
  const model = deriveDispatch({ issues, liveSessions: liveSessionIds(term, fileLive), terminalSessions: term, now: NOW }, PREFS);
  // Launcher: a fresh launch queues (instead of starting) when no slot is free.
  const launched = bead('bw-new', { status: 'open' });
  const launcher = new Launcher(
    fakeBackend([...issues, launched]) as never,
    fakeTerminals(term) as never,
    () => 1,
    () => [],
    () => undefined,
    fakeWorkspaces() as never,
  );
  const r = await launcher.launch('bw-new');
  return {
    queueSawFreeSlot: started.includes('bw-q'),
    modelSlots: model.items.filter((i) => i.usesSlot).map((i) => i.id),
    launcherSawFreeSlot: r.launched && !('queued' in r && r.queued),
    // Reconciler: `live` is liveSessionIds, the same set the model reads.
    reconcilerLive: [...liveSessionIds(term, fileLive)].sort(),
  };
}

function fakeBackend(beads: Issue[]) {
  const backend = new FakeIssueBackend();
  beads.forEach((b) => backend.seed(b));
  return backend;
}

function fakeTerminals(live: ReadonlySet<string>) {
  return {
    open() {},
    focus: () => true,
    show: () => true,
    hide: () => true,
    isLive: (id: string) => live.has(id),
    openPlain() {},
    async stop() {
      return { stopped: false as const, reason: 'no-session' as const, message: '' };
    },
  } as unknown as SessionTerminals;
}

function fakeWorkspaces() {
  return {
    async push() {},
    async discard() {},
    async ensure(id: string) {
      return { branch: `bead/${id}`, path: `C:/repo/.beads/worktrees/${id}`, created: { branch: true, worktree: true } };
    },
  };
}

suite('slots (bw-tugu): one definition of live / uses a slot', () => {
  test('usesSlot: a running or retrying label, or a registered terminal; never a closed bead', () => {
    assert.strictEqual(usesSlot(bead('a', { labels: ['dispatch-running'] })), true);
    assert.strictEqual(usesSlot(bead('a', { labels: ['dispatch-retrying'] })), true);
    assert.strictEqual(usesSlot(bead('a', { labels: ['dispatch-needs-merge'] })), false);
    assert.strictEqual(usesSlot(bead('a', { labels: ['dispatch-needs-merge'] }), new Set(['a'])), true);
    assert.strictEqual(usesSlot(bead('a', { labels: ['dispatch-needs-merge'] }), (id) => id === 'a'), true);
    assert.strictEqual(usesSlot(bead('a', { status: 'closed', labels: ['dispatch-running'] }), new Set(['a'])), false);
    assert.strictEqual(slotsUsed([bead('a', { labels: ['dispatch-running'] }), bead('b'), bead('c')], new Set(['c'])), 2);
  });

  test('a terminal is registered but its session file says ended: all four callers agree it holds the slot', async () => {
    const a = await answers([idleWithTerminal()], ['bw-term'], []);
    assert.deepStrictEqual(a, { queueSawFreeSlot: false, modelSlots: ['bw-term'], launcherSawFreeSlot: false, reconcilerLive: ['bw-term'] });
  });

  test('a session file says live but no terminal is registered: all four callers agree it holds no slot', async () => {
    const a = await answers([idleWithTerminal()], [], ['bw-term']);
    assert.deepStrictEqual(a, { queueSawFreeSlot: true, modelSlots: [], launcherSawFreeSlot: true, reconcilerLive: ['bw-term'] });
  });
});
