import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, EXCERPT_CHARS, STATES, deriveDispatch, descriptionExcerpt } from '../../../dispatch/model/dispatch';
import {
  ACTIVITY_GLYPH_ICON,
  CARD_H,
  CARD_W,
  Camera,
  GRAPH_SCALE,
  IDLE_CAMERA,
  LanesView,
  MIN_SCALE,
  PlacedTile,
  ageStamp,
  breathes,
  buildLanesView,
  cardActivity,
  cardLook,
  cardSpins,
  fitCamera,
  formatDuration,
  graphLayoutInputs,
  MAX_FIT_SCALE,
  onScreen,
  placeCanvas,
  scrollContent,
  zoomAt,
  neighborTile,
  revealDue,
  scrollTileIntoView,
  anchorScroll,
  needleActive,
  NEEDLE_PERIOD_MS,
  phaseDelayMs,
  tickerAdvance,
  TICKER_THROTTLE_MS,
  TickerState,
} from '../../../views/dispatchGraphModel';
import { LIVE_SESSIONS, NOW, bead, blocks, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const derive = (issues: Issue[]) => deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
const model = () => derive(syntheticIssues());
const cardsOf = (v: LanesView) => v.lanes.flatMap((l) => [...l.columns.flat(), ...l.plan]);

suite('cardLook: yours (bw-vsnu)', () => {
  const yours = (over: Partial<Parameters<typeof cardLook>[0]> = {}) =>
    cardLook({ state: 'yours', stale: false, stalled: false, working: false, mergedUnverified: false, unmet: [], firstFailedGate: undefined, gateLabels: [], manualClaim: false, sessionDead: false, session: undefined, ...over });

  test('a taken-over bead keeps the plain Yours/Stale word and the person icon, same as before', () => {
    assert.deepStrictEqual(yours(), { icon: 'person', word: 'Yours' });
    assert.deepStrictEqual(yours({ stale: true }), { icon: 'person', word: 'Stale' });
  });

  test('a manual claim with a live session is visibly different: In chat, plus a short owning session id', () => {
    assert.deepStrictEqual(yours({ manualClaim: true, session: 'chat-session-abc' }), { icon: 'comment-discussion', word: 'In chat chat-ses' });
  });

  test('a manual claim with no live process says so, without hover', () => {
    assert.deepStrictEqual(yours({ manualClaim: true, sessionDead: true, session: 'chat-session-abc' }), { icon: 'debug-disconnect', word: 'In chat chat-ses · ended' });
  });

  test('manualClaim never changes a non-yours state', () => {
    assert.deepStrictEqual(
      cardLook({ state: 'ready', stale: false, stalled: false, working: false, mergedUnverified: false, unmet: [], firstFailedGate: undefined, gateLabels: [], manualClaim: true, sessionDead: true, session: 'x' }),
      { icon: 'circle-large-outline', word: 'Ready' },
    );
  });
});

// bw-vczt.12: rev-4 §1's duration rule, pinned exactly.
suite('formatDuration: the rev-4 §1 duration rule', () => {
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  test('under 60m: plain minutes', () => {
    assert.strictEqual(formatDuration(0), '0m');
    assert.strictEqual(formatDuration(23 * MIN), '23m');
    assert.strictEqual(formatDuration(59 * MIN), '59m');
  });

  test('60m and over, under 24h: hours and minutes', () => {
    assert.strictEqual(formatDuration(60 * MIN), '1h 0m');
    assert.strictEqual(formatDuration(3 * HOUR + 20 * MIN), '3h 20m');
    assert.strictEqual(formatDuration(23 * HOUR + 59 * MIN), '23h 59m');
  });

  test('24h and over: whole days', () => {
    assert.strictEqual(formatDuration(24 * HOUR), '1d');
    assert.strictEqual(formatDuration(5 * DAY), '5d');
  });
});

// bw-vczt.12: card words carry the age or count wherever a source exists.
suite('cardLook: durations and counts', () => {
  const BASE: Parameters<typeof cardLook>[0] = {
    state: 'ready', stale: false, stalled: false, working: false, mergedUnverified: false, unmet: [],
    firstFailedGate: undefined, gateLabels: [], manualClaim: false, sessionDead: false,
  };

  test('queued carries its age; a missing age falls back to the bare word', () => {
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'queued', queuedAgeMs: 2 * 60_000 }), { icon: 'clock', word: 'Queued 2m' });
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'queued' }), { icon: 'clock', word: 'Queued' });
  });

  test('working and stalled carry the session age; running (neither) never does', () => {
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'in-session', working: true, sessionAgeMs: 23 * 60_000 }), { icon: 'sync', word: 'Working 23m' });
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'in-session', stalled: true, sessionAgeMs: 34 * 60_000 }), { icon: 'watch', word: 'Stalled 34m' });
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'in-session', sessionAgeMs: 5 * 60_000 }), { icon: 'sync', word: 'Running' });
  });

  test('a missing session age falls back to the bare word', () => {
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'in-session', working: true }), { icon: 'sync', word: 'Working' });
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'in-session', stalled: true }), { icon: 'watch', word: 'Stalled' });
  });

  test('retrying carries attempt/budget; a missing count or budget falls back to the bare word', () => {
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'retrying', retryCount: 1, retryBudget: 1 }), { icon: 'refresh', word: 'Retry 1/1' });
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'retrying' }), { icon: 'refresh', word: 'Retry' });
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'retrying', retryCount: 1 }), { icon: 'refresh', word: 'Retry' });
  });

  test('yours+stale carries the touched age; a missing age falls back to the bare word', () => {
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'yours', stale: true, touchedAgeMs: 5 * 24 * 60 * 60_000 }), { icon: 'person', word: 'Stale 5d' });
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'yours', stale: true }), { icon: 'person', word: 'Stale' });
  });

  test('plain yours (not stale) and merging stay bare: no source for take-over time or a merge count', () => {
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'yours', touchedAgeMs: 999 }), { icon: 'person', word: 'Yours' });
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'merging' }), { icon: 'git-merge', word: 'Merging' });
  });
});

// bw-ajwn.6, docs/design/progress.md: the current timeline entry replaces or extends the plain age.
suite('cardLook: current phase (bw-ajwn.6)', () => {
  const BASE: Parameters<typeof cardLook>[0] = {
    state: 'ready', stale: false, stalled: false, working: false, mergedUnverified: false, unmet: [],
    firstFailedGate: undefined, gateLabels: [], manualClaim: false, sessionDead: false,
  };

  test('in-session with a reported phase: the phase word with its number and duration replaces "Working", not alongside it', () => {
    assert.deepStrictEqual(
      cardLook({ ...BASE, state: 'in-session', working: true, sessionAgeMs: 23 * 60_000, currentPhase: { kind: 'phase', label: 'green', ac: 3, behavior: 2 }, currentPhaseAgeMs: 4 * 60_000 }),
      { icon: 'sync', word: 'Green 3.2 · 4m' },
    );
  });

  test('a reported phase with no ac/behavior still replaces the word, sentence-cased, with no numbering', () => {
    assert.deepStrictEqual(
      cardLook({ ...BASE, state: 'in-session', working: true, currentPhase: { kind: 'phase', label: 'scope' }, currentPhaseAgeMs: 90_000 }),
      { icon: 'sync', word: 'Scope · 1m' },
    );
  });

  test('retrying with a reported phase replaces "Retry n/m" the same way', () => {
    assert.deepStrictEqual(
      cardLook({ ...BASE, state: 'retrying', retryCount: 1, retryBudget: 2, currentPhase: { kind: 'phase', label: 'red', ac: 1, behavior: 1 }, currentPhaseAgeMs: 90_000 }),
      { icon: 'refresh', word: 'Red 1.1 · 1m' },
    );
  });

  test('verifying with an observed step appends ": <step>" and a duration to the bare "Verifying" word', () => {
    assert.deepStrictEqual(
      cardLook({ ...BASE, state: 'verifying', currentPhase: { kind: 'step', label: 'rerun' }, currentPhaseAgeMs: 60_000 }),
      { icon: 'beaker', word: 'Verifying: rerun · 1m' },
    );
  });

  test('merging with an observed step appends the same way', () => {
    assert.deepStrictEqual(
      cardLook({ ...BASE, state: 'merging', currentPhase: { kind: 'step', label: 'rebase' }, currentPhaseAgeMs: 2 * 60_000 }),
      { icon: 'git-merge', word: 'Merging: rebase · 2m' },
    );
  });

  // bw-ajwn.7: a retried step is usually seconds old -- formatDuration's floor-to-minutes would read "0m".
  test('an observed step under a minute old shows seconds, not "0m"', () => {
    assert.deepStrictEqual(
      cardLook({ ...BASE, state: 'merging', currentPhase: { kind: 'step', label: 'push' }, currentPhaseAgeMs: 20_000 }),
      { icon: 'git-merge', word: 'Merging: push · 20s' },
    );
  });

  // bw-ajwn.7: a step retrying after a push race names the attempt and cap `timelineOf` read off the prior attempt's detail.
  test('a step on its second attempt or later names the retry: "push (retry 2/3)"', () => {
    assert.deepStrictEqual(
      cardLook({ ...BASE, state: 'merging', currentPhase: { kind: 'step', label: 'push', retry: { attempt: 2, cap: 3 } }, currentPhaseAgeMs: 20_000 }),
      { icon: 'git-merge', word: 'Merging: push (retry 2/3) · 20s' },
    );
  });

  test('no events (currentPhase unset): every word is exactly what it was before this bead', () => {
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'in-session', working: true, sessionAgeMs: 23 * 60_000 }), { icon: 'sync', word: 'Working 23m' });
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'verifying' }), { icon: 'beaker', word: 'Verifying' });
    assert.deepStrictEqual(cardLook({ ...BASE, state: 'merging' }), { icon: 'git-merge', word: 'Merging' });
  });

  test('a mismatched kind (an observed step while in-session) falls back to the bare word, not a malformed label', () => {
    assert.deepStrictEqual(
      cardLook({ ...BASE, state: 'in-session', working: true, sessionAgeMs: 23 * 60_000, currentPhase: { kind: 'step', label: 'verify' }, currentPhaseAgeMs: 10_000 }),
      { icon: 'sync', word: 'Working 23m' },
    );
  });
});

// bw-jzjz.2: the glyph, activity line and quiet flag all gate on cardActivity -- present only for a working,
// non-stalled in-session item whose transcript has a known latest action.
suite('cardLook: activity glyph, line and quiet flag (bw-jzjz.2)', () => {
  const BASE: Parameters<typeof cardLook>[0] = {
    state: 'in-session', stale: false, stalled: false, working: true, mergedUnverified: false, unmet: [],
    firstFailedGate: undefined, gateLabels: [], manualClaim: false, sessionDead: false,
  };
  const ACTIVITY = { latestAction: { verb: 'Editing', target: 'src/foo.ts' }, lastOutputAt: 1_000 };

  test('a working item with activity gets the glyph (not sync) and the activity text', () => {
    assert.deepStrictEqual(cardLook({ ...BASE, ...ACTIVITY }), { icon: ACTIVITY_GLYPH_ICON, word: 'Working' });
    assert.deepStrictEqual(cardActivity({ ...BASE, ...ACTIVITY }), { line: 'Editing src/foo.ts', lines: ['Editing src/foo.ts'], lastOutputAt: 1_000 });
  });

  test('recent actions become the card\'s activity lines, newest first; the newest is still the ticker line (bw-hgdz)', () => {
    const recentActions = [
      { verb: 'Editing', target: 'src/foo.ts' },
      { verb: 'Running', target: 'npm test' },
      { verb: 'Reading', target: 'src/bar.ts' },
    ];
    assert.deepStrictEqual(cardActivity({ ...BASE, ...ACTIVITY, recentActions }), {
      line: 'Editing src/foo.ts',
      lines: ['Editing src/foo.ts', 'Running npm test', 'Reading src/bar.ts'],
      lastOutputAt: 1_000,
    });
  });

  test('an item without activity has exactly today\'s word, no line, no stamp', () => {
    assert.deepStrictEqual(cardLook(BASE), { icon: 'sync', word: 'Working' });
    assert.strictEqual(cardActivity(BASE), undefined);
  });

  test('a latest action with no output time, stalled, or not working: no activity either', () => {
    assert.strictEqual(cardActivity({ ...BASE, latestAction: ACTIVITY.latestAction }), undefined);
    assert.strictEqual(cardActivity({ ...BASE, ...ACTIVITY, stalled: true }), undefined);
    assert.strictEqual(cardActivity({ ...BASE, ...ACTIVITY, working: false }), undefined);
    assert.strictEqual(cardActivity({ ...BASE, ...ACTIVITY, state: 'retrying' }), undefined);
  });

  test('the quiet flag at >= 2m without output', () => {
    assert.strictEqual(ageStamp(1_000 + 119_999, 1_000).style, 'recent');
    assert.strictEqual(ageStamp(1_000 + 120_000, 1_000).style, 'quiet');
  });
});

// bw-jzjz.2, bw-ypkh.1: "now" under a minute, then formatDuration's minutes/hours, suffixed "ago", at their
// boundaries -- no seconds granularity (the user manages work by the minute and hour, 2026-10-19).
suite('ageStamp: the state word\'s age stamp (bw-jzjz.2, bw-ypkh.1)', () => {
  test('"now" holds for under a minute after the newest output (AC1: 59s reads "now")', () => {
    assert.deepStrictEqual(ageStamp(1_000, 1_000), { text: 'now', style: 'now' });
    assert.deepStrictEqual(ageStamp(1_000 + 59_000, 1_000), { text: 'now', style: 'now' });
  });

  test('a minute and over: formatDuration\'s minutes/hours, suffixed "ago" (AC1: 61s reads "1m", 3h20m reads "3h 20m")', () => {
    assert.deepStrictEqual(ageStamp(1_000 + 61_000, 1_000), { text: '1m ago', style: 'recent' });
    assert.deepStrictEqual(ageStamp(1_000 + 3 * 3_600_000 + 20 * 60_000, 1_000), { text: '3h 20m ago', style: 'quiet' });
  });

  test('quiet (bold amber) starts exactly at 2m without output; recent (muted) just under it', () => {
    assert.deepStrictEqual(ageStamp(1_000 + 119_999, 1_000), { text: '1m ago', style: 'recent' });
    assert.deepStrictEqual(ageStamp(1_000 + 120_000, 1_000), { text: '2m ago', style: 'quiet' });
  });

  test('a clock reading before lastOutputAt (skew) clamps to "now" rather than going negative', () => {
    assert.deepStrictEqual(ageStamp(1_000, 2_000), { text: 'now', style: 'now' });
  });
});

// bw-ypkh.1 AC3: the age stamp's clock ticks once a minute, not once a second.
suite('the Dispatch graph page: the age clock (ageClock, bw-ypkh.1 AC3)', () => {
  const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
  const GRAPH_TSX = path.join(ROOT, 'webview', 'dispatch', 'graph.tsx');

  test('ageClock: setInterval ticks setNow every 60000ms, not 1000ms', () => {
    const tsx = fs.readFileSync(GRAPH_TSX, 'utf8');
    assert.match(tsx, /window\.setInterval\(\(\) => setNow\(Date\.now\(\)\), 60_000\)/);
    assert.doesNotMatch(tsx, /window\.setInterval\(\(\) => setNow\(Date\.now\(\)\), 1000\)/);
  });
});

suite('buildLanesView: the three visible groups (bw-eptd.7 AC7)', () => {
  const flightModel = () =>
    derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-run', { parent: 'bw-e', status: 'in_progress', priority: 0, labels: ['dispatch-running'], metadata: { dispatch_session: 's-run' } }),
      bead('bw-ask', { parent: 'bw-e', status: 'in_progress', priority: 3, labels: ['dispatch-waiting'], metadata: { waiting_reason: 'question' } }),
      bead('bw-mrg', { parent: 'bw-e', status: 'in_progress', priority: 3, labels: ['dispatch-needs-merge'] }),
    ]);

  test('each in-flight card carries its visible group: Working, or Waiting on you for a question and for ready-to-merge', () => {
    const cards = cardsOf(buildLanesView(flightModel(), {}));
    const group = (id: string) => cards.find((c) => c.id === id)?.visibleGroup;
    assert.strictEqual(group('bw-run'), 'working');
    assert.strictEqual(group('bw-ask'), 'waitingOnYou');
    assert.strictEqual(group('bw-mrg'), 'waitingOnYou');
  });

  test('the In flight column puts Waiting on you before Working, even ahead of a more urgent working bead', () => {
    const lane = buildLanesView(flightModel(), {}).lanes.find((l) => l.columns[1].some((c) => c.id === 'bw-run'));
    const ids = lane!.columns[1].map((c) => c.id);
    // All three present, Working last (an indexOf comparison passed with bw-ask or bw-mrg missing: n > -1).
    const order = ids.filter((id) => ['bw-ask', 'bw-mrg', 'bw-run'].includes(id));
    assert.strictEqual(order.length, 3, ids.join(','));
    assert.strictEqual(order[2], 'bw-run', ids.join(','));
  });
});

suite('buildLanesView: the unblock path', () => {
  const chain = () =>
    derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-a', { parent: 'bw-e' }),
      bead('bw-b', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-c', { parent: 'bw-e', dependencies: blocks('bw-b') }),
      bead('bw-d', { parent: 'bw-e', dependencies: blocks('bw-c') }),
      bead('bw-side', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-shut', { parent: 'bw-e', status: 'closed' }),
      bead('bw-e2', { parent: 'bw-e', dependencies: blocks('bw-shut', 'bw-c') }),
    ]);

  test('selecting a bead highlights exactly its transitive unfinished blockers', () => {
    const v = buildLanesView(chain(), { selectedId: 'bw-d' });
    assert.deepStrictEqual([...v.path].sort(), ['bw-a', 'bw-b', 'bw-c']);
    assert.deepStrictEqual(cardsOf(v).filter((c) => c.onPath).map((c) => c.id).sort(), ['bw-a', 'bw-b', 'bw-c']);
    assert.deepStrictEqual(cardsOf(v).filter((c) => c.selected).map((c) => c.id), ['bw-d']);
    assert.deepStrictEqual(v.edges.filter((e) => e.onPath).map((e) => `${e.from}>${e.to}`).sort(), ['bw-a>bw-b', 'bw-b>bw-c', 'bw-c>bw-d']);
  });

  test('a closed blocker is not on the path, and a bead with nothing unmet has an empty path', () => {
    const m = chain();
    assert.deepStrictEqual([...buildLanesView(m, { selectedId: 'bw-e2' }).path].sort(), ['bw-a', 'bw-b', 'bw-c']);
    assert.deepStrictEqual(buildLanesView(m, { selectedId: 'bw-a' }).path, []);
    assert.deepStrictEqual(buildLanesView(m, {}).path, []);
  });

  test('a path crossing into another epic is drawn: all epics are on the canvas, and the edge is cross-lane', () => {
    const v = buildLanesView(model(), { selectedId: 'bw-xblk' });
    assert.deepStrictEqual(v.path, ['bw-r2']);
    assert.strictEqual(cardsOf(v).find((c) => c.id === 'bw-r2')?.onPath, true);
    assert.ok(v.edges.some((e) => e.from === 'bw-r2' && e.to === 'bw-xblk' && e.cross));
  });

  test('a dependency cycle does not hang and does not put the bead on its own path', () => {
    assert.ok(!buildLanesView(model(), { selectedId: 'bw-c1' }).path.includes('bw-c1'));
  });
});

suite('crossEpicStubs: cross-epic stubs at rest, full path on hover or selection (bw-gkqm.4)', () => {
  test("the cross-epic edge's stub labels name the other end: its short id and epic title", () => {
    const v = buildLanesView(model(), {});
    const e = v.edges.find((e) => e.from === 'bw-r2' && e.to === 'bw-xblk');
    assert.ok(e?.cross, 'premise: bw-r2 (Alpha) > bw-xblk (Beta) is the cross-epic edge');
    assert.strictEqual(e!.fromStubLabel, 'xblk · Beta');
    assert.strictEqual(e!.toStubLabel, 'r2 · Alpha');
  });

  test('a non-cross edge carries no stub label', () => {
    const v = buildLanesView(model(), {});
    const e = v.edges.find((e) => !e.cross);
    assert.ok(e, 'premise: at least one within-epic edge exists');
    assert.strictEqual(e!.fromStubLabel, undefined);
    assert.strictEqual(e!.toStubLabel, undefined);
  });
});

/** Cards in a `cols`-wide grid at the canvas's card size and a 48px gap, as a laid-out canvas (bw-pter: the layout
 * itself is dependencyLayout.ts's, covered by graphViewLayout.test.ts). */
function gridCanvas(ids: readonly string[], cols: number): { width: number; height: number; cards: Map<string, PlacedTile> } {
  const cards = new Map<string, PlacedTile>(ids.map((id, n) => [id, { x: 32 + (n % cols) * (CARD_W + 48), y: 32 + Math.floor(n / cols) * (CARD_H + 48) }]));
  return { width: 32 + cols * (CARD_W + 48), height: 32 + Math.ceil(ids.length / cols) * (CARD_H + 48), cards };
}

suite('buildLanesView: the downstream chain', () => {
  const chain = () =>
    derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-a', { parent: 'bw-e' }),
      bead('bw-b', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-c', { parent: 'bw-e', dependencies: blocks('bw-b') }),
      bead('bw-d', { parent: 'bw-e', dependencies: blocks('bw-c') }),
      bead('bw-side', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-shut', { parent: 'bw-e', status: 'closed', dependencies: blocks('bw-a') }),
      bead('bw-unrelated', { parent: 'bw-e' }),
    ]);

  test('selecting a bead highlights exactly its transitive open dependents', () => {
    const v = buildLanesView(chain(), { selectedId: 'bw-a' });
    assert.deepStrictEqual([...v.downstream].sort(), ['bw-b', 'bw-c', 'bw-d', 'bw-side']);
    assert.deepStrictEqual(cardsOf(v).filter((c) => c.onDownstream).map((c) => c.id).sort(), ['bw-b', 'bw-c', 'bw-d', 'bw-side']);
    assert.deepStrictEqual(v.edges.filter((e) => e.onDownstream).map((e) => `${e.from}>${e.to}`).sort(), ['bw-a>bw-b', 'bw-a>bw-side', 'bw-b>bw-c', 'bw-c>bw-d']);
  });

  test('a closed dependent is not downstream, and a bead nothing waits on has an empty downstream set', () => {
    const m = chain();
    assert.deepStrictEqual(buildLanesView(m, { selectedId: 'bw-d' }).downstream, []);
    assert.deepStrictEqual(buildLanesView(m, {}).downstream, []);
  });

  test('a dependency cycle does not hang and does not put the bead on its own downstream set', () => {
    assert.ok(!buildLanesView(model(), { selectedId: 'bw-c1' }).downstream.includes('bw-c1'));
  });
});

suite('buildLanesView: the critical path', () => {
  const branching = () =>
    derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-a', { parent: 'bw-e' }),
      bead('bw-b', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-c', { parent: 'bw-e', dependencies: blocks('bw-b') }),
      bead('bw-short', { parent: 'bw-e', dependencies: blocks('bw-a') }),
    ]);

  test('the critical path is the longest chain of unfinished blocks edges', () => {
    const v = buildLanesView(branching(), {});
    assert.deepStrictEqual(v.criticalPath, ['bw-a', 'bw-b', 'bw-c']);
    assert.deepStrictEqual(cardsOf(v).filter((c) => c.onCriticalPath).map((c) => c.id).sort(), ['bw-a', 'bw-b', 'bw-c']);
    assert.deepStrictEqual(v.edges.filter((e) => e.onCriticalPath).map((e) => `${e.from}>${e.to}`).sort(), ['bw-a>bw-b', 'bw-b>bw-c']);
  });

  test('ties resolve deterministically to the lexicographically smallest chain', () => {
    const tied = derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-p', { parent: 'bw-e' }),
      bead('bw-q', { parent: 'bw-e' }),
      bead('bw-r', { parent: 'bw-e', dependencies: blocks('bw-p') }),
      bead('bw-s', { parent: 'bw-e', dependencies: blocks('bw-q') }),
    ]);
    assert.deepStrictEqual(buildLanesView(tied, {}).criticalPath, ['bw-p', 'bw-r']);
  });

  test('a dependency cycle does not hang and yields a well-formed chain', () => {
    const cyclic = derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-p', { parent: 'bw-e', dependencies: blocks('bw-q') }),
      bead('bw-q', { parent: 'bw-e', dependencies: blocks('bw-p') }),
    ]);
    assert.deepStrictEqual(buildLanesView(cyclic, {}).criticalPath, ['bw-p', 'bw-q']);
  });
});

suite('neighborTile', () => {
  // bw-a1, bw-run, bw-b on the first row; bw-a2 under bw-a1.
  const two = () => gridCanvas(['bw-a1', 'bw-run', 'bw-b', 'bw-a2'], 3);

  test('left/right move along a row across columns; up/down move to the nearest row in x', () => {
    const l = two();
    assert.strictEqual(neighborTile(l.cards, 'bw-a1', 'right'), 'bw-run');
    assert.strictEqual(neighborTile(l.cards, 'bw-run', 'right'), 'bw-b');
    assert.strictEqual(neighborTile(l.cards, 'bw-b', 'left'), 'bw-run');
    assert.strictEqual(neighborTile(l.cards, 'bw-a1', 'down'), 'bw-a2');
    assert.strictEqual(neighborTile(l.cards, 'bw-a2', 'up'), 'bw-a1');
    for (const id of l.cards.keys()) {
      for (const dir of ['up', 'down', 'left', 'right'] as const) {
        assert.notStrictEqual(neighborTile(l.cards, id, dir), id, `${id} ${dir} never returns itself`);
      }
    }
  });

  test('an edge card has no neighbour in the direction that runs off the layout', () => {
    const l = two();
    assert.strictEqual(neighborTile(l.cards, 'bw-a1', 'up'), undefined);
    assert.strictEqual(neighborTile(l.cards, 'bw-a1', 'left'), undefined);
    assert.strictEqual(neighborTile(l.cards, 'bw-missing', 'up'), undefined);
  });
});

suite('fitCamera and scrollTileIntoView: pan/zoom over a 100+ bead epic', () => {
  const layout = () =>
    gridCanvas(
      Array.from({ length: 120 }, (_, n) => `bw-h${String(n).padStart(3, '0')}`),
      4,
    );

  test('Fit fits the canvas width (up to 1x): a tall canvas is read by panning, not shrunk to a speck', () => {
    const l = layout();
    assert.ok(l.height > 2500, 'the fixture is far taller than the viewport');
    const cam = fitCamera(l, 700, 900);
    assert.ok(Math.abs(l.width * cam.scale - (700 - 16)) < 1e-6, 'scaled to the viewport width less the margin');
    assert.ok(l.height * cam.scale > 900, 'and still overflows vertically');
    assert.strictEqual(fitCamera(l, l.width * 4, l.height * 4).scale, MAX_FIT_SCALE, 'Fit stops enlarging at the cap, however much room there is');
  });

  test('Fit never shrinks below the legibility floor, even in a very narrow viewport', () => {
    assert.strictEqual(fitCamera(layout(), 200, 500).scale, MIN_SCALE);
  });

  test('Fit on nothing (zero-sized canvas or viewport) is the idle camera', () => {
    assert.deepStrictEqual(fitCamera({ width: 0, height: 0 }, 700, 500), IDLE_CAMERA);
    assert.deepStrictEqual(fitCamera(layout(), 0, 0), IDLE_CAMERA);
  });

  test('selecting a card off the bottom of the viewport scrolls it fully into view', () => {
    const l = layout();
    const before = l.cards.get('bw-h119')!;
    assert.ok(before.y + CARD_H > 500);
    const cam = scrollTileIntoView(IDLE_CAMERA, l.cards, 'bw-h119', 700, 500);
    const top = before.y * cam.scale + cam.y;
    assert.ok(top >= 0 && top + CARD_H * cam.scale <= 500 + 1e-6);
  });

  test('a card already fully visible is left alone; an unplaced id leaves the camera unchanged', () => {
    const l = layout();
    const cam = fitCamera(l, 20000, 20000);
    assert.deepStrictEqual(scrollTileIntoView(cam, l.cards, 'bw-h000', 20000, 20000), cam);
    assert.deepStrictEqual(scrollTileIntoView(cam, l.cards, 'bw-missing', 20000, 20000), cam);
  });
});

suite('graph scroll anchor (bw-mysd.4): a card that moved in a new layout stays where the reader saw it', () => {
  test('a card pushed down by cards inserted above scrolls the pane by the same scaled distance', () => {
    const scroll = anchorScroll(0.5, { left: 30, top: 400 }, { x: 100, y: 800 }, { x: 100, y: 1000 });
    assert.deepStrictEqual(scroll, { left: 30, top: 500 });
  });

  test('a card that moved sideways and up scrolls both ways, scaled', () => {
    assert.deepStrictEqual(anchorScroll(2, { left: 10, top: 300 }, { x: 600, y: 900 }, { x: 400, y: 800 }), { left: -390, top: 100 });
  });

  test('its on-screen position is the same before and after', () => {
    const cam = { scale: 0.75, x: 8, y: 8 };
    const from = { x: 250, y: 640 };
    const to = { x: 330, y: 910 };
    const before = { left: 40, top: 200 };
    const after = anchorScroll(cam.scale, before, from, to);
    assert.ok(Math.abs(to.x * cam.scale + cam.x - after.left - (from.x * cam.scale + cam.x - before.left)) < 1e-9);
    assert.ok(Math.abs(to.y * cam.scale + cam.y - after.top - (from.y * cam.scale + cam.y - before.top)) < 1e-9);
  });

  test('an anchor missing from either layout leaves the scroll alone', () => {
    const scroll = { left: 5, top: 7 };
    assert.deepStrictEqual(anchorScroll(1, scroll, undefined, { x: 1, y: 1 }), scroll);
    assert.deepStrictEqual(anchorScroll(1, scroll, { x: 1, y: 1 }, undefined), scroll);
  });
});

suite('fitCamera starts at 1x, left-aligned (bw-pdhb): the Dependencies/Focus views\' scale, shrinking only in a narrow box', () => {
  const size = { width: 1024, height: 3000 };

  test('a box wider than the canvas: scale 1, never above, at any width', () => {
    assert.strictEqual(MAX_FIT_SCALE, 1);
    for (const vw of [1040, 1600, 2600, 5000]) {
      assert.strictEqual(fitCamera(size, vw, 900).scale, 1, `box ${vw}`);
    }
  });

  test('a box narrower than the canvas: the width-bound scale below 1, floored at MIN_SCALE', () => {
    const cam = fitCamera(size, 700, 900);
    assert.ok(Math.abs(cam.scale - (700 - 16) / 1024) < 1e-9 && cam.scale < 1, `scale ${cam.scale}`);
    assert.strictEqual(fitCamera(size, 200, 900).scale, MIN_SCALE);
  });

  test('in a box wider than the canvas, the canvas sits at the left margin, not centred', () => {
    const cam = fitCamera(size, 2600, 1800);
    assert.strictEqual(cam.x, 16 / 2);
    assert.strictEqual(cam.y, 16 / 2);
    assert.strictEqual(placeCanvas(0.5).x, 8, 'zoomed out with Ctrl+wheel, too');
  });

  test('the 13px card title draws at 13px at Fit in a wide box', () => {
    assert.strictEqual(13 * fitCamera(size, 2000, 1200).scale, 13);
  });
});

suite('fitCamera width-first (bw-reme.11, capped at 1x by bw-pdhb): no sideways scroll at Fit', () => {
  // A demo-sized all-epics canvas: 60 cards, four wide.
  const complex = gridCanvas(
    Array.from({ length: 60 }, (_, i) => `c${i}`),
    4,
  );
  const margins = (size: { width: number; height: number }, cam: Camera, vw: number) => ({
    left: cam.x,
    right: vw - (cam.x + size.width * cam.scale),
    top: cam.y,
  });
  const PAD = 8;

  test('a box wider than the canvas (3200x2800): 1x at the left margin, the space to the right left empty', () => {
    assert.ok(complex.height > 2000, 'the fixture is a tall graph');
    const cam = fitCamera(complex, 3200, 2800);
    const m = margins(complex, cam, 3200);
    assert.ok(m.left <= PAD + 1e-6 && m.top <= PAD + 1e-6, JSON.stringify({ cam, m }));
    assert.strictEqual(cam.scale, 1);
  });

  test('a 1000x700 box: the content spans the width and scrolls below', () => {
    const cam = fitCamera(complex, 1000, 700);
    const m = margins(complex, cam, 1000);
    assert.ok(m.left <= PAD + 1e-6 && m.right <= PAD + 1e-6, JSON.stringify({ cam, m }));
  });

  test('a short graph is not blown up past 1x, and a tall one scrolls rather than shrinking to fit its height', () => {
    const short = gridCanvas(['a'], 4);
    assert.strictEqual(fitCamera(short, 5000, 400).scale, MAX_FIT_SCALE);
    const cam = fitCamera(complex, 900, 300);
    assert.ok(Math.abs(cam.scale - (900 - 16) / complex.width) < 1e-9, 'width-first even in a short box');
  });
});

suite('scrolling canvas (bw-gptn): the wheel scrolls to the end of the graph, Ctrl+wheel zooms', () => {
  const size = { width: 1024, height: 3000 };

  test('the scrolling content is the whole scaled canvas plus its margins, so its last row can be scrolled to', () => {
    const cam = fitCamera(size, 700, 500);
    const content = scrollContent(size, cam);
    assert.ok(Math.abs(content.width - 700) < 1e-6, 'at Fit there is nothing to scroll sideways');
    assert.ok(Math.abs(content.height - (cam.y + size.height * cam.scale + cam.y)) < 1e-6, 'the full height, a margin above and below');
  });

  test('a canvas narrower than the viewport starts at the margin (bw-pdhb); so does a wider one, which scrolls sideways', () => {
    assert.strictEqual(placeCanvas(0.5).x, 8);
    const wide = placeCanvas(2);
    assert.strictEqual(wide.x, 8);
    assert.strictEqual(scrollContent(size, wide).width, 8 + 2048 + 8);
    assert.deepStrictEqual(fitCamera(size, 700, 500), placeCanvas((700 - 16) / 1024), 'Fit is the width-fitting scale, placed');
  });

  test('on screen, the camera is the content camera less the scroll offset', () => {
    assert.deepStrictEqual(onScreen({ scale: 0.5, x: 20, y: 8 }, { left: 5, top: 300 }), { scale: 0.5, x: 15, y: -292 });
  });

  test('zooming keeps the canvas point under the pointer under it', () => {
    const cam = fitCamera(size, 700, 500);
    const scroll = { left: 0, top: 900 };
    const at = { x: 300, y: 200 };
    const before = onScreen(cam, scroll);
    const g = { x: (at.x - before.x) / before.scale, y: (at.y - before.y) / before.scale };
    const z = zoomAt(size, cam, scroll, 700, at.x, at.y, 1.5);
    assert.strictEqual(z.cam.scale, 1.5);
    const after = onScreen(z.cam, z.scroll);
    assert.ok(Math.abs(g.x * after.scale + after.x - at.x) < 1e-6 && Math.abs(g.y * after.scale + after.y - at.y) < 1e-6);
  });
});

suite('the canvas card (bw-hgdz)', () => {
  test('the card is 416 x 132, twice rev-4\'s 208 x 66', () => {
    assert.strictEqual(GRAPH_SCALE, 2);
    assert.deepStrictEqual([CARD_W, CARD_H], [416, 132]);
  });
});

suite('buildLanesView: rev-4 §2 lanes and columns', () => {
  const colIds = (l: LanesView['lanes'][number]) => l.columns.map((c) => c.map((x) => x.id));
  const withGate = () =>
    derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-a', { parent: 'bw-e' }),
      bead('bw-b', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-c', { parent: 'bw-e', dependencies: blocks('bw-b') }),
      bead('bw-run', { parent: 'bw-e', status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-gate', { parent: 'bw-e', labels: ['needs-design'] }),
      bead('bw-lone'),
    ]);

  test('beads land in Ready, In flight, Next, Later by group and depth; gated beads go to the Needs planning band', () => {
    const v = buildLanesView(withGate(), {});
    const e = v.lanes.find((l) => l.id === 'bw-e')!;
    assert.deepStrictEqual(colIds(e), [['bw-a'], ['bw-run'], ['bw-b'], ['bw-c']]);
    assert.deepStrictEqual(e.plan.map((c) => c.id), ['bw-gate']);
  });

  test('lanes run in epic order, then No epic last; a scope shows just its one lane', () => {
    const m = withGate();
    assert.deepStrictEqual(buildLanesView(m, {}).lanes.map((l) => l.id), ['bw-e', 'none']);
    assert.deepStrictEqual(buildLanesView(m, { scopeEpicId: 'bw-e' }).lanes.map((l) => l.id), ['bw-e']);
    assert.deepStrictEqual(buildLanesView(m, { scopeEpicId: 'none' }).lanes.map((l) => l.id), ['none']);
  });

  test('every open bead appears on the canvas exactly once, in the shipped fixture too', () => {
    for (const m of [withGate(), model()]) {
      const v = buildLanesView(m, {});
      const seen = v.lanes.flatMap((l) => [...l.columns.flat(), ...l.plan]).map((c) => c.id);
      assert.deepStrictEqual([...seen].sort(), m.items.map((i) => i.id).sort());
    }
  });

  test('a card carries the model attention and group, its state word and a codicon', () => {
    const m = withGate();
    const v = buildLanesView(m, {});
    const a = v.lanes[0].columns[0][0];
    assert.strictEqual(a.attention, 'ignore');
    assert.strictEqual(a.group, 'ready');
    assert.strictEqual(a.word, 'Ready');
    assert.strictEqual(a.icon, 'circle-large-outline');
    assert.strictEqual(v.lanes[0].columns[2][0].word, 'Blocked by 1');
  });

  test('a legacy dispatch-submitted card reads as Verifying until the reconciler migrates it (bw-eptd.6)', () => {
    const m = derive([...syntheticIssues(), bead('bw-sub', { status: 'in_progress', labels: ['dispatch-submitted'] })]);
    const v = buildLanesView(m, {});
    const c = cardsOf(v).find((x) => x.id === 'bw-sub')!;
    assert.strictEqual(c.state, 'verifying');
    assert.strictEqual(c.icon, 'beaker');
  });

  test('edges join a blocker to the bead waiting on it; selecting marks the path', () => {
    const v = buildLanesView(withGate(), { selectedId: 'bw-c' });
    assert.deepStrictEqual(v.edges.map((e) => `${e.from}>${e.to}`), ['bw-a>bw-b', 'bw-b>bw-c']);
    assert.ok(v.edges.every((e) => e.onPath));
    assert.deepStrictEqual(v.path, ['bw-a', 'bw-b']);
  });

  test('graphLayoutInputs: one group per lane, its cards in lane order, done cards only with Show done (bw-pter)', () => {
    const m = derive([bead('bw-e', { issueType: 'epic', title: 'E' }), bead('bw-a', { parent: 'bw-e' }), bead('bw-d', { parent: 'bw-e', status: 'closed' })]);
    const v = buildLanesView(m, {});
    assert.deepStrictEqual(graphLayoutInputs(v, false).beads, [{ id: 'bw-a', epic: 'bw-e' }]);
    assert.deepStrictEqual(graphLayoutInputs(v, true).beads, [
      { id: 'bw-a', epic: 'bw-e' },
      { id: 'bw-d', epic: 'bw-e' },
    ]);
    assert.deepStrictEqual(graphLayoutInputs(v, true).groups.map((g) => g.id), v.lanes.map((l) => l.id));
  });

  test('graphLayoutInputs keeps only the edges whose two ends are drawn', () => {
    const v = buildLanesView(withGate(), {});
    const inputs = graphLayoutInputs(v, false);
    const drawn = new Set(inputs.beads.map((b) => b.id));
    assert.ok(inputs.edges.length > 0 && inputs.edges.every((e) => drawn.has(e.from) && drawn.has(e.to)));
    assert.deepStrictEqual(inputs.edges, v.edges.map((e) => ({ from: e.from, to: e.to })));
  });
});

suite('buildLanesView: a card carries its session for the context menu (bw-vczt.7)', () => {
  test('set from the item, absent without one', () => {
    const v = buildLanesView(derive([...syntheticIssues(), bead('bw-ses', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_session: 's-1' } })]), {});
    assert.strictEqual(cardsOf(v).find((c) => c.id === 'bw-ses')!.session, 's-1');
    assert.ok(!('session' in cardsOf(v).find((c) => c.id === 'bw-r1')!));
  });

  test('carries manualClaim for a manual claim, so its context menu hides Hand back to system and Take over (bw-vsnu)', () => {
    const v = buildLanesView(derive([...syntheticIssues(), bead('bw-chat', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'chat-1' } })]), {});
    assert.strictEqual(cardsOf(v).find((c) => c.id === 'bw-chat')!.manualClaim, true);
    assert.ok(!('manualClaim' in cardsOf(v).find((c) => c.id === 'bw-yours')!), 'a taken-over yours card carries no manualClaim key');
  });
});

// bw-vczt.8, rev-4 §4: Breathe motion for agent-active states, static under prefers-reduced-motion.
suite('breathes: which cards carry the Breathe layer', () => {
  const WORKING = [false, true];
  test('exactly running+working, retrying+working, verifying and merging', () => {
    const got = STATES.flatMap((state) => WORKING.filter((working) => breathes({ state, stalled: false, working })).map((working) => `${state}${working ? '+working' : ''}`));
    assert.deepStrictEqual(got.sort(), ['in-session+working', 'merging', 'merging+working', 'retrying+working', 'verifying', 'verifying+working'].sort());
  });

  test('a stalled running bead never breathes, even if working', () => {
    assert.strictEqual(breathes({ state: 'in-session', stalled: true, working: true }), false);
  });

  test('a stalled running bead\'s card word is Stalled, not the rev-4 mockup\'s Silent (bw-vfgr)', () => {
    const got = cardLook({ state: 'in-session', stale: false, stalled: true, working: false, mergedUnverified: false, unmet: [], firstFailedGate: undefined, gateLabels: [], manualClaim: false, sessionDead: false });
    assert.strictEqual(got.word, 'Stalled');
  });

  test('only the sync and refresh icons spin, and only while the card breathes', () => {
    assert.deepStrictEqual(cardSpins({ state: 'in-session', stalled: false, working: true }), true);
    assert.deepStrictEqual(cardSpins({ state: 'retrying', stalled: false, working: true }), true);
    assert.deepStrictEqual(cardSpins({ state: 'in-session', stalled: false, working: false }), false);
    assert.deepStrictEqual(cardSpins({ state: 'verifying', stalled: false, working: false }), false);
    assert.deepStrictEqual(cardSpins({ state: 'merging', stalled: false, working: false }), false);
  });

  test('buildLanesView marks the breathing card and not a queued or idle running one', () => {
    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, workingSessions: new Set(['bw-run']), now: NOW }, PREFS);
    const cards = cardsOf(buildLanesView(m, {}));
    const run = cards.find((c) => c.id === 'bw-run');
    assert.ok(run, 'bw-run is on the canvas');
    assert.strictEqual(run.breathing, true);
    assert.strictEqual(run.spinning, true);
    assert.deepStrictEqual(cards.filter((c) => c.breathing).map((c) => c.state).sort(), ['in-session']);
  });

  test('a retrying bead with a busy live session breathes and spins too', () => {
    const issues = [...syntheticIssues(), bead('bw-retry', { status: 'in_progress', labels: ['dispatch-retrying'] })];
    const m = deriveDispatch({ issues, liveSessions: new Set([...LIVE_SESSIONS, 'bw-retry']), workingSessions: new Set(['bw-run', 'bw-retry']), now: NOW }, PREFS);
    const cards = cardsOf(buildLanesView(m, {}));
    const retry = cards.find((c) => c.id === 'bw-retry');
    assert.ok(retry, 'bw-retry is on the canvas');
    assert.strictEqual(retry.breathing, true);
    assert.strictEqual(retry.spinning, true);
  });
});

// bw-appv AC1: needle phase -- every card's delay derives from one clock value (same ms modulo 3200).
suite('needle phase: the needle shares one clock across every card (bw-appv)', () => {
  test('needleActive is true only for a working in-session card, a working retry, or a merge', () => {
    assert.strictEqual(needleActive({ state: 'in-session', working: true, stalled: false }), true);
    assert.strictEqual(needleActive({ state: 'in-session', working: true, stalled: true }), false, 'stalled never gets a needle, even working');
    assert.strictEqual(needleActive({ state: 'in-session', working: false, stalled: false }), false);
    assert.strictEqual(needleActive({ state: 'retrying', working: true, stalled: false }), true);
    assert.strictEqual(needleActive({ state: 'retrying', working: false, stalled: false }), false);
    assert.strictEqual(needleActive({ state: 'merging', working: false, stalled: false }), true);
    assert.strictEqual(needleActive({ state: 'verifying', working: true, stalled: false }), false, 'verifying breathes but has no needle -- the handoff lists only working/retrying/merging');
    assert.strictEqual(needleActive({ state: 'queued', working: false, stalled: false }), false);
    assert.strictEqual(needleActive({ state: 'needs-input', working: false, stalled: false }), false);
    assert.strictEqual(needleActive({ state: 'session-lost', working: false, stalled: false }), false);
  });

  test('every card reads the same clock: two calls with the same now give the identical delay', () => {
    const now = 1_712_345_678;
    const a = phaseDelayMs(now, NEEDLE_PERIOD_MS);
    const b = phaseDelayMs(now, NEEDLE_PERIOD_MS);
    assert.strictEqual(a, b);
    assert.strictEqual(a, -(now % NEEDLE_PERIOD_MS));
  });

  test('the delay is the negative of now modulo 3200ms, the handoff\'s draw period', () => {
    assert.strictEqual(NEEDLE_PERIOD_MS, 3200);
    assert.strictEqual(phaseDelayMs(0, NEEDLE_PERIOD_MS), 0);
    assert.strictEqual(phaseDelayMs(3200, NEEDLE_PERIOD_MS), 0);
    assert.strictEqual(phaseDelayMs(1600, NEEDLE_PERIOD_MS), -1600);
    assert.strictEqual(phaseDelayMs(4800, NEEDLE_PERIOD_MS), -1600);
  });
});

// bw-appv AC2: ticker -- unchanged text never rolls; updates faster than 1.5s show only the latest.
suite('ticker: the activity line rolls only for changed text, throttled to one per ~1.5s (bw-appv)', () => {
  test('the first line ever shown never rolls (nothing to roll from)', () => {
    const r = tickerAdvance(undefined, 'Editing a.ts', 1_000);
    assert.deepStrictEqual(r.state, { text: 'Editing a.ts', rolledAt: 1_000 });
    assert.strictEqual(r.rolled, false);
  });

  test('unchanged text never rolls, however many times it repeats', () => {
    const state: TickerState = { text: 'Editing a.ts', rolledAt: 1_000 };
    const r = tickerAdvance(state, 'Editing a.ts', 1_000 + 10 * TICKER_THROTTLE_MS);
    assert.strictEqual(r.rolled, false);
    assert.strictEqual(r.state, state, 'the same state object comes back -- no new roll clock either');
  });

  test('a changed line, at least 1.5s after the last roll, rolls in', () => {
    const state: TickerState = { text: 'Editing a.ts', rolledAt: 1_000 };
    const r = tickerAdvance(state, 'Editing b.ts', 1_000 + TICKER_THROTTLE_MS);
    assert.deepStrictEqual(r.state, { text: 'Editing b.ts', rolledAt: 1_000 + TICKER_THROTTLE_MS });
    assert.strictEqual(r.rolled, true);
  });

  test('updates faster than 1.5s show only the latest text, with no roll for the ones skipped', () => {
    let state: TickerState = { text: 'A', rolledAt: 1_000 };
    let r = tickerAdvance(state, 'B', 1_100);
    assert.strictEqual(r.rolled, false);
    assert.strictEqual(r.state.text, 'B');
    state = r.state;
    r = tickerAdvance(state, 'C', 1_200);
    assert.strictEqual(r.rolled, false);
    assert.strictEqual(r.state.text, 'C', 'the burst collapses to the latest line');
    assert.strictEqual(r.state.rolledAt, 1_000, 'the throttle window still counts from the last real roll, not from a skipped update');
  });

  test('once the throttle window has passed, the next changed line rolls normally', () => {
    let state: TickerState = { text: 'A', rolledAt: 1_000 };
    let r = tickerAdvance(state, 'B', 1_100); // throttled
    r = tickerAdvance(r.state, 'C', 1_000 + TICKER_THROTTLE_MS + 1);
    assert.strictEqual(r.rolled, true);
    assert.strictEqual(r.state.text, 'C');
    assert.strictEqual(r.state.rolledAt, 1_000 + TICKER_THROTTLE_MS + 1);
  });
});

suite('dispatch.css: the motion layer', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../../../../webview/dispatch/dispatch.css'), 'utf8');
  const block = (re: RegExp) => css.match(re)?.[0] ?? '';

  test('the layer is a flat blue tint on a 5s ease-in-out infinite breath, under the text', () => {
    const layer = block(/\.motion\s*\{[^}]*\}/);
    for (const decl of ['position: absolute', 'inset: 0', 'border-radius: inherit', 'pointer-events: none', 'z-index: 0', 'color-mix(in srgb, var(--blue) 10%, transparent)', '5s ease-in-out infinite']) {
      assert.ok(layer.includes(decl), `.motion has ${decl}`);
    }
    assert.match(css, /@keyframes breathe\s*\{[\s\S]*?opacity: 0\.2[\s\S]*?50%[\s\S]*?opacity: 1/);
    assert.match(css, /\.card > \.line1,[^{]*\{[^}]*z-index: 1/);
  });

  test('under prefers-reduced-motion the layer is static at 6% and the spin stops', () => {
    const reduced = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\n\}/g)].map((m) => m[0]).join('\n');
    assert.ok(reduced.includes('.motion'), 'reduce block styles .motion');
    assert.ok(reduced.includes('animation: none'), 'animation stops');
    assert.ok(reduced.includes('color-mix(in srgb, var(--blue) 6%, transparent)'), '6% static tint');
    assert.ok(reduced.includes('opacity: 1'), 'full opacity, so the tint is exactly 6%');
    assert.ok(reduced.includes('.spin'), 'spin class is neutralised');
  });

  test('the old working-pulse keyframe is gone', () => {
    assert.ok(!css.includes('working-pulse'));
  });
});

// bw-appv: the needle, the ticker roll and the age crossfade -- CSS assertions, since the animation
// timing and the reduced-motion fallback are not otherwise unit-testable.
suite('dispatch.css: the needle, ticker roll and age crossfade (bw-appv)', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../../../../webview/dispatch/dispatch.css'), 'utf8');
  const block = (re: RegExp) => css.match(re)?.[0] ?? '';
  const reduced = block(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\n\}/);

  test('the needle draws over 3.2s, cubic-bezier, infinite, inside a fixed-width track', () => {
    assert.match(css, /@keyframes needle-draw\s*\{[\s\S]*?width: 0[\s\S]*?85%[\s\S]*?width: 100%[\s\S]*?100%[\s\S]*?opacity: 0/);
    const needle = block(/\.card \.needle \{[^}]*\}/);
    assert.ok(needle.includes('needle-draw 3.2s cubic-bezier(0.4, 0, 0.6, 1) infinite'), 'the needle animation matches the handoff\'s keyframes exactly');
    const track = block(/\.card \.needle-track \{[^}]*\}/);
    for (const decl of ['position: absolute', 'bottom: 3px', 'height: 7px']) {
      assert.ok(track.includes(decl), `.needle-track has ${decl}`);
    }
  });

  test('has-needle grows the card\'s bottom padding to make room for it', () => {
    assert.match(css, /\.card\.has-needle\s*\{[^}]*padding-bottom: 10px/);
  });

  test('the age crossfades exactly once per style, by key (not on every tick)', () => {
    assert.match(css, /@keyframes age-crossfade\s*\{[\s\S]*?opacity: 0[\s\S]*?opacity: 1/);
    assert.match(css, /\.card \.age:not\(\.age-now\)\s*\{[^}]*animation: age-crossfade 0\.5s ease/);
  });

  test('the ticker rolls its stacked lines up one line height over ~500ms', () => {
    assert.match(css, /@keyframes ticker-roll\s*\{[\s\S]*?translateY\(0\)[\s\S]*?translateY\(-18px\)/);
    assert.match(css, /\.card \.activity-lines\.rolling\s*\{[^}]*animation: ticker-roll 0\.5s cubic-bezier\(0\.3, 0, 0\.2, 1\)/);
  });

  test('under prefers-reduced-motion: the needle is a static full-width thread with no tip, the age never crossfades, and the ticker never rolls', () => {
    assert.ok(reduced.includes('.card .needle'), 'reduce block styles .needle');
    assert.match(reduced, /\.card \.needle\s*\{[^}]*width: 100%[^}]*animation: none/);
    assert.match(reduced, /\.card \.needle-tip\s*\{[^}]*display: none/);
    assert.match(reduced, /\.card \.age:not\(\.age-now\)\s*\{[^}]*animation: none/);
    assert.match(reduced, /\.card \.activity-lines\.rolling\s*\{[^}]*animation: none/);
  });
});

// bw-hgdz: the card's size comes from CARD_W/CARD_H (graph.tsx sets them as --card-w/--card-h), never a CSS literal.
suite('dispatch.css: the card at 2x, with its full title (bw-hgdz)', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../../../../webview/dispatch/dispatch.css'), 'utf8');
  const tsx = fs.readFileSync(path.resolve(__dirname, '../../../../webview/dispatch/graph.tsx'), 'utf8');
  const block = (re: RegExp) => css.match(re)?.[0] ?? '';

  test('the card\'s width and height are the CSS variables the page sets from CARD_W and CARD_H, not literals', () => {
    const card = block(/\n\.card \{[^}]*\}/);
    assert.match(card, /width: var\(--card-w\);/);
    assert.match(card, /height: var\(--card-h\);/);
    assert.ok(!/\b(208|66)px\b/.test(card), card);
    assert.match(tsx, /'--card-w': `\$\{CARD_W\}px`/);
    assert.match(tsx, /'--card-h': `\$\{CARD_H\}px`/);
  });

  test('the needle\'s bead strip follows the card width rather than rev-4\'s 188px', () => {
    assert.match(block(/\.card \.needle-beads::before \{[^}]*\}/), /width: calc\(var\(--card-w\) - 20px\)/);
  });

  test('the title is never clamped, with or without activity', () => {
    assert.ok(!/line-clamp/.test(block(/\.card \.ctitle \{[^}]*\}/)), 'no clamp on .ctitle');
    assert.ok(!/\.card\.has-activity \.ctitle/.test(css), 'no has-activity rule cutting it to one line');
  });
});

suite('the card\'s description excerpt (bw-hgdz)', () => {
  test('whitespace collapses to single spaces; empty or blank has none', () => {
    assert.strictEqual(descriptionExcerpt('First line.\n\n  Second   line.'), 'First line. Second line.');
    assert.strictEqual(descriptionExcerpt(undefined), undefined);
    assert.strictEqual(descriptionExcerpt('  \n '), undefined);
  });

  test(`a long description is cut at a word boundary within ${EXCERPT_CHARS} characters, ending in an ellipsis`, () => {
    const long = Array.from({ length: 100 }, (_, n) => `word${n}`).join(' ');
    const got = descriptionExcerpt(long)!;
    assert.ok(got.length <= EXCERPT_CHARS, `${got.length}`);
    assert.ok(got.endsWith('…'), got);
    assert.ok(long.startsWith(got.slice(0, -1)), 'a prefix of the text');
    assert.match(got, /word\d+…$/, 'never mid-word');
  });

  test('a bead\'s card carries the excerpt when it has a description, and no excerpt key when it does not', () => {
    const v = buildLanesView(derive([bead('bw-d', { description: 'Make the cards bigger.' }), bead('bw-n')]), {});
    const cards = cardsOf(v);
    assert.strictEqual(cards.find((c) => c.id === 'bw-d')!.excerpt, 'Make the cards bigger.');
    assert.ok(!('excerpt' in cards.find((c) => c.id === 'bw-n')!));
  });
});

suite('revealDue: Show Bead… scrolls its card into view once per request (bw-twjg)', () => {
  const cards = new Map([['bw-a', {}]]);

  test('no request: nothing to scroll to', () => {
    assert.strictEqual(revealDue(undefined, 0, cards), undefined);
  });

  test('a new request for a drawn card scrolls to it, even if that card is already selected', () => {
    assert.strictEqual(revealDue({ id: 'bw-a', n: 1 }, 0, cards), 'bw-a');
  });

  test('a request already handled does not scroll again (panning away stays put)', () => {
    assert.strictEqual(revealDue({ id: 'bw-a', n: 1 }, 1, cards), undefined);
  });

  test('a card not laid out yet (its epic is still being drawn) waits, then scrolls once it is', () => {
    assert.strictEqual(revealDue({ id: 'bw-b', n: 2 }, 1, cards), undefined);
    assert.strictEqual(revealDue({ id: 'bw-b', n: 2 }, 1, new Map([['bw-b', {}]])), 'bw-b');
  });
});
