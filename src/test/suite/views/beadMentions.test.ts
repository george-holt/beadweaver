import * as assert from 'assert';
import type { DispatchItem } from '../../../dispatch/model/dispatch';
import { findBeadMentions, knownIn, linkifyBeadIds, resolveBead, ResolveStore } from '../../../views/beadMentions';
import { BEAD_PILL_STYLE, PANEL_STYLE } from '../../../views/html';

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

/** bw-suxd.5: every `span.bead-pill` in `html`, with the context its right-click menu gets. */
function pillsIn(html: string): { id: string; context: Record<string, unknown> }[] {
  const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return [...html.matchAll(/<span class="bead-pill" tabindex="0" title="[^"]*" data-vscode-context="([^"]*)">([^<]*)<\/span>/g)].map((m) => ({ id: m[2], context: JSON.parse(unescape(m[1])) }));
}

suite('beadMentions: linkifyBeadIds (bw-suxd.5)', () => {
  const resolve = (id: string) => resolveBead(STORE, id);

  test('pills a known id with its full context, every flag explicit; leaves an unknown id and the self id plain', () => {
    assert.deepStrictEqual(pillsIn(linkifyBeadIds('waits on bw-open', resolve, 'bw-open')), []);
    const pills = pillsIn(linkifyBeadIds('bw-mine waits on bw-open, not bw-zzzz', resolve, 'bw-mine'));
    assert.deepStrictEqual(pills, [
      {
        id: 'bw-open',
        context: { webviewSection: 'bead', id: 'bw-open', beadState: 'in-session', beadSession: true, beadTerminal: true, beadManual: false, beadEpic: false, beadHeld: true, beadEnded: false, beadStalled: false, beadStopped: false, beadNeverStarted: false, preventDefaultContextMenuItems: true },
      },
    ]);
  });

  test('an epic pills with beadEpic, a closed bead with an empty state, a manual claim with beadManual', () => {
    const pills = pillsIn(linkifyBeadIds('bw-epic bw-done bw-mine', resolve));
    assert.deepStrictEqual(
      pills.map((p) => [p.id, p.context.beadState, p.context.beadEpic, p.context.beadManual, p.context.beadSession]),
      [
        ['bw-epic', '', true, false, false],
        ['bw-done', '', false, false, false],
        ['bw-mine', 'yours', false, true, false],
      ],
    );
  });

  test('markup in the text stays escaped, around and between pills', () => {
    const html = linkifyBeadIds('<script>x</script> & bw-open "q"', resolve);
    assert.ok(html.startsWith('&lt;script&gt;x&lt;/script&gt; &amp; <span class="bead-pill"'), html);
    assert.ok(html.endsWith('>bw-open</span> &quot;q&quot;'), html);
    assert.ok(!html.includes('<script>'));
  });

  test('the pill style declares a border (never colour alone) and ships in the shared panel style', () => {
    assert.match(BEAD_PILL_STYLE, /\.bead-pill \{[^}]*border: 1px solid/);
    assert.ok(PANEL_STYLE.includes(BEAD_PILL_STYLE));
  });
});
