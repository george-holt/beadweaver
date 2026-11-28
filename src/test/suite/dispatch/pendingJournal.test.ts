import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { appendLocalEvent, isLocalEvent, readLocalEvents } from '../../../backend/localEvents';
import { EventLog, eventsFromComments } from '../../../dispatch/events';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { openActionsInJournal } from '../../../dispatch/pendingJournal';
import { allBeadNodes } from '../../../views/dispatchTreeModel';
import { LIVE_SESSIONS, NOW, syntheticIssues } from './model/fixture';

/**
 * bw-gyke.5: a pending action survives a window reload because the bead journal (bw-events/<id>.jsonl) holds what the
 * user asked and what came of it. The scratch beads directory is a temp folder; nothing here touches a real repo or store.
 */

const PREFS = { rankMode: 'epic', cap: 5, gateLabels: [], staleAfterDays: 5 } as const;

interface Rig {
  root: string;
  /** Every comment text that would reach the shared store (bd), i.e. every one `isLocalEvent` does not keep local. */
  sharedWrites: string[];
  registry: PendingActions;
  flush(): Promise<void>;
}

/** A registry journaling to a scratch repo, routing writes as `BdBackend.addComment` does: local events to the file, the rest counted as bead writes. */
function rig(root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pending-journal-'))): Rig {
  const sharedWrites: string[] = [];
  const log = new EventLog(
    {
      addComment: async (id, text) => {
        if (isLocalEvent(text)) {
          appendLocalEvent(root, id, text);
        } else {
          sharedWrites.push(text);
        }
      },
    },
    { log: () => undefined, now: () => Date.parse('2026-11-27T20:00:00Z'), background: true },
  );
  return { root, sharedWrites, registry: new PendingActions(log), flush: () => log.flush() };
}

const journalOf = (root: string, id: string) => eventsFromComments(readLocalEvents(root, id));

suite('a pending action is journaled and survives a reload (bw-gyke.5)', () => {
  test('AC1: a Starting bead is still pending in a fresh registry built from the journal, and the view models show it', async () => {
    const before = rig();
    before.registry.start('bw-merge', 'merge');
    await before.flush();

    // The window reloads: a new registry, built from nothing but the journal on disk.
    const after = new PendingActions();
    after.restore(openActionsInJournal(before.root));
    assert.strictEqual(after.get('bw-merge')?.action, 'merge');

    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, { ...PREFS, gateLabels: [] });
    const node = allBeadNodes(m, after).find((n) => n.id === 'bw-merge')!;
    assert.match(node.description, /^Merging…/);
    assert.strictEqual(allBeadNodes(m).find((n) => n.id === 'bw-merge')!.description.startsWith('Merging…'), false, 'without the restore the row reads as before');
  });

  test('AC1: an action that has a result is not restored, and a later request after a result is', async () => {
    const r = rig();
    r.registry.start('bw-done', 'verify');
    r.registry.finish('bw-done'); // a Verify now ends on its run's result, not on a state (bw-gyke.9)
    r.registry.start('bw-failed', 'merge');
    r.registry.fail('bw-failed', 'bw-failed changed before it could be merged');
    r.registry.start('bw-again', 'merge');
    r.registry.fail('bw-again', 'first try failed');
    r.registry.start('bw-again', 'merge');
    await r.flush();
    assert.deepStrictEqual(
      openActionsInJournal(r.root).map((o) => [o.id, o.action]),
      [['bw-again', 'merge']],
    );
  });

  test('AC1: no journal directory is no pending action, never an error', () => {
    assert.deepStrictEqual(openActionsInJournal(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pending-empty-'))), []);
  });

  test('AC2: the journal reads asked, then done, with times', async () => {
    const r = rig();
    r.registry.start('bw-ok', 'sling');
    r.registry.resolveAgainst(() => 'queued');
    await r.flush();
    const lines = journalOf(r.root, 'bw-ok');
    assert.deepStrictEqual(
      lines.map((e) => e.kind),
      ['request', 'result'],
    );
    assert.deepStrictEqual(lines[0], { v: 1, at: '2026-11-27T20:00:00.000Z', kind: 'request', action: 'sling' });
    assert.deepStrictEqual(lines[1], { v: 1, at: '2026-11-27T20:00:00.000Z', kind: 'result', action: 'sling', ok: true });
  });

  test('AC2: the journal reads asked, then failed with the reason, with times', async () => {
    const r = rig();
    r.registry.start('bw-no', 'merge');
    r.registry.fail('bw-no', 'bw-no changed before it could be merged');
    await r.flush();
    const lines = journalOf(r.root, 'bw-no');
    assert.deepStrictEqual(
      lines.map((e) => e.kind),
      ['request', 'result'],
    );
    assert.deepStrictEqual(lines[1], { v: 1, at: '2026-11-27T20:00:00.000Z', kind: 'result', action: 'merge', ok: false, reason: 'bw-no changed before it could be merged' });
  });

  test('AC3: one Start writes nothing to the bead store: every line it produces is a local journal line', async () => {
    const r = rig();
    r.registry.start('bw-a', 'sling');
    r.registry.setPhase('bw-a', 'Creating worktree');
    r.registry.resolveAgainst(() => 'queued');
    await r.flush();
    assert.deepStrictEqual(r.sharedWrites, [], 'no bead write; main writes none for a pending mark either');
    assert.strictEqual(journalOf(r.root, 'bw-a').length, 2);
  });

  test('a registry with no journal behaves as before and writes nothing', () => {
    const p = new PendingActions();
    assert.strictEqual(p.start('bw-a', 'merge'), true);
    p.fail('bw-a', 'x');
    assert.strictEqual(p.failureFor('bw-a'), 'x');
  });
});
