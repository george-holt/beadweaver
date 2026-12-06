import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { deriveDispatch, DispatchModel, DispatchPrefs, WAITING_REASON_PRESENTATION } from '../../../dispatch/model/dispatch';
import { cardLook } from '../../../views/dispatchGraphModel';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { allBeadNodes, BeadNode, workingNode } from '../../../views/dispatchTreeModel';
import { activeBeadsNeedsYouRows, needsYouNodes, NeedsYouChild } from '../../../views/needsYouModel';
import { bead, NOW } from '../dispatch/model/fixture';

// bw-eptd.3 AC4: every surface says "Waiting on you" and names the reason with a word and an icon.

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 7 };

function waiting(id: string, reason: string, labels: string[] = ['dispatch-waiting']): Issue {
  return bead(id, { status: 'in_progress', labels, metadata: { waiting_reason: reason, dispatch_session: '11111111-2222-4333-8444-555555555555' } });
}

function model(issues: Issue[], live: string[] = []): DispatchModel {
  return deriveDispatch({ issues, liveSessions: new Set(live), terminalSessions: new Set(live), now: NOW }, PREFS);
}

const CASES = [
  { id: 'bw-q', reason: 'question', word: 'Waiting on the user · Question', icon: 'question' },
  { id: 'bw-b', reason: 'blocked', word: 'Waiting on the user · Blocked on a decision', icon: 'debug-pause' },
  { id: 'bw-c', reason: 'checks-failed', word: 'Waiting on the user · Checks failed', icon: 'error' },
  { id: 'bw-m', reason: 'conflict', word: 'Waiting on the user · Merge conflict', icon: 'git-compare' },
  // bw-derz AC3: a handoff that failed its acceptance criteria has its own word and icon on every surface.
  { id: 'bw-u', reason: 'criteria-unmet', word: 'Waiting on the user · Acceptance criteria not met', icon: 'checklist' },
] as const;

suite('Waiting on you, on every surface (bw-eptd.3 AC4)', () => {
  const m = model(CASES.map((c) => waiting(c.id, c.reason)));

  test('the presentation table gives every reason a word and an icon', () => {
    for (const [reason, p] of Object.entries(WAITING_REASON_PRESENTATION)) {
      assert.ok(p.word.length > 0 && p.icon.length > 0, reason);
      assert.notStrictEqual(p.word, 'Blocked', 'never the bare word the blocked-on-beads state uses');
    }
  });

  test('Needs You: each row names its reason with its word and shows its icon', () => {
    const rows = new Map<string, NeedsYouChild>();
    for (const g of needsYouNodes(m)) {
      if (g.kind === 'group') {
        assert.match(g.label, /^Waiting on the user · /, g.label);
        g.children.forEach((c) => rows.set(c.id, c));
      }
    }
    for (const c of CASES) {
      const row = rows.get(c.id);
      assert.ok(row, c.id);
      assert.match(row.description ?? '', new RegExp(c.word.replace(/[·]/g, '.')), c.id);
      assert.strictEqual(row.icon, c.icon, c.id);
    }
  });

  test('Active Beads (Needs you node): the same word and icon per reason', () => {
    const rows = activeBeadsNeedsYouRows(m) as BeadNode[];
    for (const c of CASES) {
      const row = rows.find((r) => r.id === c.id);
      assert.ok(row, c.id);
      // Flat under the Needs You header (bw-hbeg): the reason's own word, without the "Waiting on you · " lead-in.
      assert.match(row.description ?? '', new RegExp(c.word.replace(/^Waiting on the user · /, '')), c.id);
      assert.strictEqual(row.icon, c.icon, c.id);
    }
  });

  test('the trees (All Issues rows): "Waiting on you · <reason>" and the reason icon', () => {
    const rows = allBeadNodes(m);
    for (const c of CASES) {
      const row = rows.find((r) => r.id === c.id)!;
      assert.ok((row.description ?? '').startsWith(c.word), `${c.id}: ${row.description}`);
      assert.strictEqual(row.icon, c.icon, c.id);
    }
  });

  test('the Graph: each card leads with its reason icon and the word', () => {
    for (const c of CASES) {
      const look = cardLook(m.items.find((i) => i.id === c.id)!);
      assert.deepStrictEqual(look, { icon: c.icon, word: c.word }, c.id);
    }
  });

  test('the Dispatch panel: the bead rows and the inspector say "Waiting on you · <reason>"', () => {
    for (const c of CASES) {
      const view = buildDispatchView(m, c.id, NOW);
      assert.strictEqual(view.beads.find((b) => b.id === c.id)?.stateLabel, c.word, c.id);
      assert.strictEqual(view.selected?.stateLabel, c.word, c.id);
    }
  });

  test('bw-derz AC3: criteria-unmet is its own Needs You group, apart from the failed group, ordered with the answer-first kinds', () => {
    const both = model([waiting('bw-u', 'criteria-unmet'), waiting('bw-c', 'checks-failed')]);
    assert.deepStrictEqual(both.needsYou.map((e) => [e.id, e.kind]), [['bw-c', 'failed'], ['bw-u', 'criteria-unmet']]);
    const groups = needsYouNodes(both).filter((n) => n.kind === 'group');
    assert.deepStrictEqual(groups.map((g) => g.kind === 'group' && g.needsYouKind), ['failed', 'criteria-unmet']);
    const unmet = groups.find((g) => g.kind === 'group' && g.needsYouKind === 'criteria-unmet');
    assert.ok(unmet?.kind === 'group');
    assert.match(unmet.label, /Acceptance criteria not met/);
    assert.strictEqual(unmet.icon, 'checklist');
    assert.match(unmet.children[0].contextValue, /^needsyou\.criteria-unmet/);
  });

  test('a bead still carrying a legacy label reads the same way until the reconciler migrates it', () => {
    const legacy = model([bead('bw-old', { status: 'in_progress', labels: ['dispatch-needs-input'] }), bead('bw-old2', { status: 'in_progress', labels: ['dispatch-failed'] })]);
    assert.deepStrictEqual(cardLook(legacy.items.find((i) => i.id === 'bw-old')!), { icon: 'question', word: 'Waiting on the user · Question' });
    assert.deepStrictEqual(cardLook(legacy.items.find((i) => i.id === 'bw-old2')!), { icon: 'error', word: 'Waiting on the user · Checks failed' });
  });

  test('a live session R8 moved to dispatch-waiting is still in session (Show Session reaches it), and says Waiting on you · Question', () => {
    const live = model([waiting('bw-live', 'question')], ['bw-live']);
    const item = live.items[0];
    assert.strictEqual(item.state, 'in-session');
    assert.strictEqual(item.sessionWaiting, true);
    assert.deepStrictEqual(live.needsYou, [{ id: 'bw-live', kind: 'session-waiting' }]);
    assert.deepStrictEqual(cardLook(item), { icon: 'question', word: 'Waiting on the user · Question' });
    const rows = activeBeadsNeedsYouRows(live) as BeadNode[];
    assert.match(rows[0].description ?? '', /Question/);
    assert.deepStrictEqual(workingNode(live).children, [], 'not shown as Working');
  });
});
