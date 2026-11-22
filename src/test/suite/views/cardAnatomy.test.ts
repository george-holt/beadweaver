import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { KIND_ORDER, KIND_SHAPE, cardKindOf, doneText, kindCounts, liveNameOf, metaLineOf, phaseName, progressOf, progressText } from '../../../views/cardAnatomy';

const root = path.resolve(__dirname, '../../../..');
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

suite('cardAnatomy (bw-zwhb): the six card kinds, progress modes, meta line and header bar', () => {
  test('AC1: all six kinds draw a different icon shape, so greyscale tells them apart', () => {
    const shapes = Object.values(KIND_SHAPE);
    assert.strictEqual(shapes.length, 6);
    assert.strictEqual(new Set(shapes).size, 6);
  });

  test('states collapse to the six kinds; a waiting reason or a merge to approve is a decision, not a failure', () => {
    assert.strictEqual(cardKindOf({ state: 'ready' }), 'ready');
    assert.strictEqual(cardKindOf({ state: 'in-session' }), 'running');
    assert.strictEqual(cardKindOf({ state: 'verifying' }), 'running');
    assert.strictEqual(cardKindOf({ state: 'needs-input' }), 'decision');
    assert.strictEqual(cardKindOf({ state: 'awaiting-merge' }), 'decision');
    assert.strictEqual(cardKindOf({ state: 'failed', waitingReason: 'blocked' }), 'decision');
    assert.strictEqual(cardKindOf({ state: 'failed' }), 'failed');
    assert.strictEqual(cardKindOf({ state: 'in-session', stalled: true }), 'failed');
    assert.strictEqual(cardKindOf({ state: 'waiting' }), 'blocked');
    assert.strictEqual(cardKindOf({ state: 'closed', done: true }), 'done');
  });

  test('bw-kvka: a queued bead waiting on its blockers is blocked; other queued beads stay running', () => {
    assert.strictEqual(cardKindOf({ state: 'queued', queueWaitReason: 'blocked' }), 'blocked');
    assert.strictEqual(cardKindOf({ state: 'queued', queueWaitReason: 'sessions' }), 'running');
    assert.strictEqual(cardKindOf({ state: 'queued', queueWaitReason: 'pool:db' }), 'running');
    assert.strictEqual(cardKindOf({ state: 'queued' }), 'running');
    assert.strictEqual(cardKindOf({ state: 'in-session', queueWaitReason: 'blocked' }), 'running');
  });

  test('AC4: a reported phase gives "step N of M"; no recognised phase gives "steps unknown"', () => {
    assert.deepStrictEqual(progressOf({ label: 'read-source' }), { mode: 'known', step: 2, total: 8 });
    assert.strictEqual(progressText(progressOf({ label: 'green: tests' })), 'step 6 of 8');
    assert.deepStrictEqual(progressOf({ label: 'rebase' }), { mode: 'unknown' });
    assert.deepStrictEqual(progressOf(undefined), { mode: 'unknown' });
    assert.strictEqual(progressText({ mode: 'unknown' }), 'steps unknown');
  });

  test('bw-jjgt: a running card\'s live line names its own state: a phase only while in session, the card word otherwise', () => {
    assert.strictEqual(liveNameOf({ state: 'in-session', phase: { label: 'red', ac: 1, behavior: 1 }, word: 'Red 1.1 · 4m' }), 'Red 1.1');
    assert.strictEqual(liveNameOf({ state: 'in-session', word: 'Working 4m' }), 'Working');
    assert.strictEqual(liveNameOf({ state: 'merging', word: 'Merging' }), 'Merging');
    // A phase left over from the session ("handoff") must not outlive the state it was reported in.
    assert.strictEqual(liveNameOf({ state: 'merging', phase: { label: 'handoff' }, word: 'Merging: push · 3s' }), 'Merging: push · 3s');
    assert.strictEqual(liveNameOf({ state: 'verifying', word: 'Verifying · rerun' }), 'Verifying · rerun');
  });

  test('the phase name is sentence-cased and keeps the reported ac.behavior', () => {
    assert.strictEqual(phaseName({ label: 'read-source' }), 'Read-source');
    assert.strictEqual(phaseName({ label: 'red', ac: 3, behavior: 2 }), 'Red 3.2');
  });

  test('the meta line appears only when informative', () => {
    assert.deepStrictEqual(metaLineOf({ kind: 'ready', waitingOn: [], unblocks: ['xmcn', 'vjcv'] }), { text: 'Unblocks xmcn, vjcv' });
    assert.deepStrictEqual(metaLineOf({ kind: 'blocked', waitingOn: ['xmcn'], unblocks: [] }), { text: 'Waiting on xmcn' });
    assert.deepStrictEqual(metaLineOf({ kind: 'done', waitingOn: [], unblocks: [], verified: { passed: true, ago: '2h ago' } }), { text: '✓ Verify passed · 2h ago', tone: 'green' });
    assert.deepStrictEqual(metaLineOf({ kind: 'decision', waitingOn: [], unblocks: [], options: 3 }), { text: 'Agent is asking · 3 options', tone: 'amber' });
    assert.strictEqual(metaLineOf({ kind: 'ready', waitingOn: [], unblocks: [] }), undefined);
    assert.strictEqual(metaLineOf({ kind: 'running', waitingOn: [], unblocks: [] }), undefined);
  });

  test('metaLineOf: a Ready to merge card reads "Verify passed", with its age when known, never "Agent is asking"', () => {
    assert.deepStrictEqual(metaLineOf({ kind: 'decision', state: 'awaiting-merge', waitingOn: [], unblocks: [] }), { text: '✓ Verify passed', tone: 'green' });
    assert.deepStrictEqual(metaLineOf({ kind: 'decision', state: 'awaiting-merge', waitingOn: [], unblocks: [], ago: '3m ago' }), { text: '✓ Verify passed · 3m ago', tone: 'green' });
  });

  test('metaLineOf: a card waiting on a question keeps "Agent is asking"', () => {
    assert.deepStrictEqual(metaLineOf({ kind: 'decision', state: 'needs-input', waitingOn: [], unblocks: [], options: 2 }), { text: 'Agent is asking · 2 options', tone: 'amber' });
  });

  test('the header bar: one entry per kind present, done to blocked, zero kinds omitted', () => {
    const counts = kindCounts(['blocked', 'done', 'ready', 'running', 'done', 'decision']);
    assert.deepStrictEqual(counts.map((c) => c.kind), ['done', 'running', 'decision', 'ready', 'blocked']);
    assert.strictEqual(counts[0].count, 2);
    assert.deepStrictEqual(KIND_ORDER[0], 'done');
    assert.strictEqual(doneText(9, 15), '9 / 15 done');
  });
});

suite('card redesign wiring (bw-zwhb): source-level checks of the webview and CSS', () => {
  const css = read('webview/dispatch/dispatch.css') + read('webview/dispatch/depGraph.css');
  const card = read('webview/dispatch/graph.tsx');
  const box = read('webview/dispatch/epicBox.tsx');

  test('AC2: the header row reserves the ⋯ slot and keeps the ID unshrinkable', () => {
    assert.match(css, /\.card \.cid\s*\{[^}]*white-space: nowrap/);
    assert.match(css, /\.card-more\s*\{[^}]*width: 24px/);
    assert.match(css, /\.card-more\s*\{[^}]*height: 22px/);
  });

  test('AC3: IDs, state labels, buttons and legend items never wrap', () => {
    for (const sel of ['.card .cid', '.card .state-label', '.group-legend .legend-item']) {
      const esc = sel.replace(/[.\s]/g, (m) => (m === '.' ? '\\.' : '\\s+'));
      assert.match(css, new RegExp(`${esc}[^{]*\\{[^}]*white-space: nowrap`), sel);
    }
  });

  test('bw-cfwm AC1: the card face draws no Open session / Stop / Decide… buttons; its verbs live in the menus', () => {
    assert.doesNotMatch(card, /live-actions|decide-btn|Decide…|Open session/);
    assert.doesNotMatch(css, /\.live-actions|\.decide-btn/);
    assert.match(card, /<MoreActions/);
  });

  test('bw-cfwm AC2: each verb a removed button really performed is in the webview context menu (the one the ⋯ opens) for its states', () => {
    const menu = (JSON.parse(read('package.json')).contributes.menus['webview/context'] as Array<{ command: string; when: string }>).reduce<Record<string, string>>((m, e) => ({ ...m, [e.command]: e.when }), {});
    const covers = (command: string, state: string) => {
      const states = /beadState =~ \/\^\(([^)]*)\)\$\//.exec(String(menu[command]))?.[1];
      return states !== undefined && new RegExp(`^(${states})$`).test(state);
    };
    // Stop: only in-session (the catalogue's states; every other running kind was a no-op).
    assert.ok(covers('beadweaver.stopBead', 'in-session'));
    // Open session: every state the catalogue lists (running kinds in-session, retrying, verifying, merging, yours).
    for (const s of ['in-session', 'retrying', 'verifying', 'merging', 'yours']) {
      assert.ok(covers('beadweaver.showSessionBead', s), s);
    }
    // Decide…: merge review on awaiting-merge, View decision on failed (the catalogue allowed it nowhere else).
    assert.ok(covers('beadweaver.mergeReviewBead', 'awaiting-merge'));
    assert.ok(covers('beadweaver.viewDecisionBead', 'failed'));
  });

  test('AC4: both progress modes are drawn, the sweep with the specified keyframes', () => {
    assert.match(card, /progress-seg/);
    assert.match(card, /progress-sweep/);
    assert.match(css, /@keyframes sweep\s*\{\s*0%\s*\{\s*left: -35%;?\s*\}\s*100%\s*\{\s*left: 100%/);
    assert.match(css, /3\.2s ease-in-out infinite/);
    assert.match(css, /@keyframes pulse-seg/);
  });

  test('AC6: elapsed time shows once (no "· now" age stamp) and the orange left border and "0 steps" are gone', () => {
    assert.doesNotMatch(card, /class=\{`age age-/);
    assert.match(css, /\.dep-box\s*\{[^}]*border-left-width: 1px/);
    assert.match(box, /data\.steps > 0/);
  });

  test('AC5: Shift+F10 opens the native context menu; arrows move the peek; Esc closes the panel', () => {
    assert.match(card, /F10/);
    assert.match(card, /openNativeMenu/);
    assert.match(card, /peekFollows|peek !== undefined[\s\S]{0,200}setPeek/);
  });
});
