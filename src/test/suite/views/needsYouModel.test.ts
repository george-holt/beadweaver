import * as assert from 'assert';
import { DispatchPrefs, NeedsYouEntry, deriveDispatch } from '../../../dispatch/model/dispatch';
import { newNeedsYou, needsYouBadge, needsYouNodes, parseNotifyOn, statusBarState } from '../../../views/needsYouModel';
import { bead, LIVE_SESSIONS, NOW, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = (over: Partial<DispatchPrefs> = {}) => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, { ...PREFS, ...over });

suite('needsYouNodes', () => {
  test('the groups hold exactly the model needs-you list, each entry once, in the model order', () => {
    const m = model();
    const groups = needsYouNodes(m).filter((n) => n.kind === 'group');
    const flat = groups.flatMap((g) => g.children.map((c) => `${g.needsYouKind}:${c.id}`));
    assert.deepStrictEqual(flat, m.needsYou.map((e) => `${e.kind}:${e.id}`));
    assert.ok(flat.length >= 5, 'the fixture exercises most kinds');
  });

  test('a group is labelled with its count, and an empty kind has no group', () => {
    const m = model();
    const groups = needsYouNodes(m).filter((n) => n.kind === 'group');
    for (const g of groups) {
      assert.match(g.label, new RegExp(`\\(${g.children.length}\\)$`));
    }
    const kinds = new Set(m.needsYou.map((e) => e.kind));
    assert.deepStrictEqual(groups.map((g) => g.needsYouKind), [...new Set(m.needsYou.map((e) => e.kind))]);
    assert.strictEqual(groups.length, kinds.size);
  });

  test('a needs-input child offers Answer; other kinds do not', () => {
    const groups = needsYouNodes(model()).filter((n) => n.kind === 'group');
    for (const g of groups) {
      for (const c of g.children) {
        assert.strictEqual(c.contextValue, g.needsYouKind === 'needs-input' ? 'needsyou.needs-input' : `needsyou.${g.needsYouKind}`);
      }
    }
  });

  test('a summary node counts the beads without acceptance criteria, and is absent when there are none', () => {
    const m = model();
    const summary = needsYouNodes(m).find((n) => n.kind === 'summary')!;
    assert.ok(summary);
    assert.match(summary.label, new RegExp(`^${m.ledger.noCriteria} bead`));
    const clean = deriveDispatch({ issues: [bead('bw-a')], liveSessions: new Set(), now: NOW }, PREFS);
    assert.strictEqual(needsYouNodes(clean).length, 0);
  });
});

suite('needsYouBadge', () => {
  test('equals the needs-you count and does not move with eligible work', () => {
    const m = model();
    assert.strictEqual(needsYouBadge(m), m.needsYou.length);
    assert.ok(m.queue.length > 0);
    const more = deriveDispatch(
      { issues: [...syntheticIssues(), bead('bw-extra1'), bead('bw-extra2')], liveSessions: LIVE_SESSIONS, now: NOW },
      PREFS,
    );
    assert.ok(more.queue.length > m.queue.length);
    assert.strictEqual(needsYouBadge(more), needsYouBadge(m));
  });
});

suite('statusBarState', () => {
  test('text is "$(pulse) slots/cap · n held · n need you", derived from the ledger', () => {
    const m = model();
    const held = m.ledger.byState['session-lost'] + m.ledger.byState['needs-input'] + m.ledger.byState.failed + m.ledger.byState['awaiting-merge'] + m.ledger.byState.yours;
    const s = statusBarState(m);
    assert.strictEqual(s.text, `$(pulse) ${m.ledger.slotsUsed}/${m.ledger.cap} · ${held} held · ${m.needsYou.length} need you`);
  });

  test('warns when slots are idle while eligible work waits', () => {
    const m = model();
    assert.ok(m.ledger.free > 0 && m.queue.length > 0);
    assert.strictEqual(statusBarState(m).warning, true);
  });

  test('no warning when every slot is used, or when nothing is eligible', () => {
    assert.strictEqual(statusBarState(model({ cap: 2 })).warning, false); // bw-run + bw-lost fill both slots
    const idle = deriveDispatch({ issues: [bead('bw-a', { acceptanceCriteria: '' })], liveSessions: new Set(), now: NOW }, PREFS);
    assert.strictEqual(statusBarState(idle).warning, false);
  });
});

suite('newNeedsYou / parseNotifyOn', () => {
  const e = (id: string, kind: NeedsYouEntry['kind']): NeedsYouEntry => ({ id, kind });

  test('only the kinds listed in notifyOn raise, and only entries that were not already there', () => {
    const next = [e('a', 'failed'), e('b', 'needs-input'), e('c', 'stale'), e('d', 'failed')];
    const prev = [e('d', 'failed')];
    assert.deepStrictEqual(newNeedsYou(prev, next, new Set(['failed'])), [e('a', 'failed')]);
    assert.deepStrictEqual(newNeedsYou(prev, next, new Set(['failed', 'stale'])), [e('a', 'failed'), e('c', 'stale')]);
    assert.deepStrictEqual(newNeedsYou(prev, next, new Set()), []);
  });

  test('the first model is a baseline: nothing raises', () => {
    assert.deepStrictEqual(newNeedsYou(undefined, [e('a', 'failed')], new Set(['failed'])), []);
  });

  test('a bead whose kind changed is new again', () => {
    assert.deepStrictEqual(newNeedsYou([e('a', 'needs-input')], [e('a', 'failed')], new Set(['failed'])), [e('a', 'failed')]);
  });

  test('parseNotifyOn keeps known kinds, defaults on a bad value', () => {
    assert.deepStrictEqual([...parseNotifyOn(['failed', 'bogus', 7])], ['failed']);
    assert.deepStrictEqual([...parseNotifyOn(undefined)].sort(), ['awaiting-merge', 'failed', 'needs-input', 'session-lost']);
    assert.deepStrictEqual([...parseNotifyOn([])], []);
  });
});
