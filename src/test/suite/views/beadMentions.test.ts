import * as assert from 'assert';
import type { DispatchItem } from '../../../dispatch/model/dispatch';
import { findBeadMentions, knownIn, resolveBead, ResolveStore } from '../../../views/beadMentions';

const KNOWN = new Set(['bw-kdnq', 'bw-kdnq.1', 'bw-7z1']);
const known = (id: string) => KNOWN.has(id);
const ids = (text: string) => findBeadMentions(text, known).map((m) => m.id);

/** Only the fields `resolveBead` reads; the rest of a `DispatchItem` is irrelevant here. */
function item(id: string, over: Partial<DispatchItem> = {}): DispatchItem {
  return { id, title: `Title ${id}`, state: 'ready', terminal: false, manualClaim: false, onHold: false, mergedUnverified: false, ...over } as DispatchItem;
}

const STORE: ResolveStore = {
  model: {
    items: [item('bw-open', { state: 'in-session', session: 'sess-1', terminal: true, onHold: true }), item('bw-mine', { state: 'yours', manualClaim: true, labelConflict: ['a', 'b'] })],
    epics: [{ id: 'bw-epic', title: 'An epic', capstone: '', priority: 2, order: 1, done: 0, open: 1, inFlight: 0, eligible: 1 }],
    closedItems: [{ id: 'bw-done', title: 'Done', issueType: 'task', blocks: [] }],
  },
};

suite('beadMentions: findBeadMentions', () => {
  test('skips an id the bead set does not know, and bw-kdnqx (not read as bw-kdnq)', () => {
    assert.deepStrictEqual(ids('see bw-zzzz and bw-kdnqx here'), []);
  });

  test('matches a child id, an id in parentheses and a grandfathered id', () => {
    assert.deepStrictEqual(ids('bw-kdnq.1 (bw-kdnq) bw-7z1'), ['bw-kdnq.1', 'bw-kdnq', 'bw-7z1']);
  });

  test("excludes a trailing period, and the offsets cover exactly the id", () => {
    const text = 'Blocked by bw-kdnq.';
    const [m] = findBeadMentions(text, known);
    assert.deepStrictEqual(m, { start: 11, end: 18, id: 'bw-kdnq' });
    assert.strictEqual(text.slice(m.start, m.end), 'bw-kdnq');
    assert.deepStrictEqual(ids('Child bw-kdnq.1.'), ['bw-kdnq.1']);
  });

  test('is word-bounded on both sides', () => {
    assert.deepStrictEqual(ids('xbw-kdnq foo-bw-kdnq bw-kdnq_x bw-kdnq.md'), []);
    assert.deepStrictEqual(ids('bead/bw-kdnq, "bw-7z1"'), ['bw-kdnq', 'bw-7z1']);
  });

  test('knownIn accepts open items, epics and closed items of the model, nothing else', () => {
    const isKnown = knownIn(STORE);
    assert.deepStrictEqual(['bw-open', 'bw-epic', 'bw-done', 'bw-nope'].map(isKnown), [true, true, true, false]);
    assert.strictEqual(knownIn({ model: undefined })('bw-open'), false);
  });
});

suite('beadMentions: resolveBead', () => {
  test('returns the state and the menu flags for an open item', () => {
    assert.deepStrictEqual(resolveBead(STORE, 'bw-open'), {
      kind: 'open',
      id: 'bw-open',
      title: 'Title bw-open',
      state: 'in-session',
      session: true,
      terminal: true,
      manual: false,
      held: true,
      labelConflict: false,
      mergedUnverified: false,
    });
    const mine = resolveBead(STORE, 'bw-mine');
    assert.ok(mine.kind === 'open' && mine.manual && mine.labelConflict && !mine.session && !mine.terminal);
  });

  test('returns epic, closed or unknown otherwise', () => {
    assert.deepStrictEqual(resolveBead(STORE, 'bw-epic'), { kind: 'epic', id: 'bw-epic', title: 'An epic' });
    assert.deepStrictEqual(resolveBead(STORE, 'bw-done'), { kind: 'closed', id: 'bw-done', title: 'Done' });
    assert.deepStrictEqual(resolveBead(STORE, 'bw-nope'), { kind: 'unknown', id: 'bw-nope' });
    assert.deepStrictEqual(resolveBead({ model: undefined }, 'bw-open'), { kind: 'unknown', id: 'bw-open' });
  });
});
