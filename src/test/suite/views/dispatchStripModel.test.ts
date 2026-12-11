import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { CapacityReading } from '../../../dispatch/capacity';
import { StoredEvent } from '../../../dispatch/events';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { allBeadNodes } from '../../../views/dispatchTreeModel';
import { buildStripView, welcomeRows } from '../../../views/dispatchStripModel';
import { activeBeadsNeedsYouCount } from '../../../views/needsYouModel';
import type { CapacityAsk } from '../../../dispatch/capacityGate';
import { LIVE_SESSIONS, NOW, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = () => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);

function phaseEvent(at: string, phase: string, over: Partial<StoredEvent> = {}): StoredEvent {
  return { v: 1, at, kind: 'phase', phase, ...over } as StoredEvent;
}

suite('buildStripView: the sidebar dispatch strip (bw-reme.4: the shared 7-state bar)', () => {
  test('its state bar is the panel view’s own (same groups, order and counts as DispatchView.stateBar)', () => {
    const m = model();
    const panel = buildDispatchView(m, undefined);
    const strip = buildStripView(m);
    assert.deepStrictEqual(strip.stateBar, panel.stateBar);
    assert.deepStrictEqual(strip.slots, panel.slots);
  });

  test('the text line is "n running · n need you · n ready", with no cap value (bw-hxxz)', () => {
    const m = model();
    const { stateBar, slots } = buildDispatchView(m, undefined);
    const strip = buildStripView(m);
    const need = activeBeadsNeedsYouCount(m); // bw-hfze.3: the sidebar group's count, not the state bar's 'you' segment
    const ready = stateBar.find((s) => s.group === 'ready')!.count;
    assert.strictEqual(strip.text, `${slots.used} running · ${need} need the user · ${ready} ready`);
    assert.ok(!strip.text.includes('/cap') && !strip.text.includes(`/${slots.cap}`), 'no cap value in the strip text');
  });

  test('the view names no next bead: the strip has no Start #1 button to label (bw-zqwg)', () => {
    const m = model();
    assert.ok(m.queue.length > 0, 'the fixture has an eligible bead');
    assert.ok(!('next' in buildStripView(m)), 'StripView.next is gone');
  });

  test('welcome state: present with no open beads, absent otherwise, and its action opens the create form (bw-thax.2)', () => {
    const empty = deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS);
    const w = buildStripView(empty).welcome;
    assert.ok(w, 'empty store shows the welcome');
    assert.strictEqual(w.action.command, 'beadweaver.createIssue');
    assert.match(w.criteriaNote, /acceptance criteria/i);
    assert.strictEqual(buildStripView(model()).welcome, undefined, 'a store with beads does not');
  });

  test('welcome rows (Active Beads, empty store): the first row opens the create form (bw-thax.2)', () => {
    const rows = welcomeRows();
    assert.strictEqual(rows[0].command, 'beadweaver.createIssue');
    assert.ok(rows.some((r) => /acceptance criteria/i.test(r.message)));
  });

  test('with nothing eligible the text line reads all zeros', () => {
    const empty = deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS);
    assert.strictEqual(buildStripView(empty).text, '0 running · 0 need the user · 0 ready');
  });

  test('no events: current is empty, same as before this bead', () => {
    assert.deepStrictEqual(buildStripView(model()).current, []);
  });
});

suite('buildStripView: the capacity meters (bw-hjrn.16, the panel ledger row\'s own)', () => {
  const reading = (utilization: number, remainingMs: number) => ({ utilization, resetsAt: new Date(NOW + remainingMs).toISOString() });
  const CAPACITY: CapacityReading = {
    window: reading(46, 2.5 * 60 * 60 * 1000),
    week: reading(62, 3.5 * 24 * 60 * 60 * 1000),
    observedAt: new Date(NOW).toISOString(),
    sessionId: 'probe-1',
  };

  for (const [name, capacity] of [
    ['with a reading', CAPACITY],
    ['with no reading', undefined],
  ] as const) {
    test(`${name}: the same meters, order and fields as buildDispatchView for the same model and time`, () => {
      const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity }, PREFS);
      const strip = buildStripView(m, NOW);
      assert.deepStrictEqual(strip.capacityMeters, buildDispatchView(m, undefined, NOW).capacityMeters);
      assert.deepStrictEqual(
        strip.capacityMeters.map((c) => c.label),
        ['Window', 'Week'],
      );
      assert.ok(strip.capacityMeters.every((c) => c.hasReading === (capacity !== undefined)));
    });
  }
});

suite('buildStripView: the low-fuel warning next to the meters (bw-hjrn.9)', () => {
  const reading = (utilization: number, remainingMs: number) => ({ utilization, resetsAt: new Date(NOW + remainingMs).toISOString() });
  const capacity = (window: number, week: number): CapacityReading => ({
    window: reading(window, 2.5 * 60 * 60 * 1000),
    week: reading(week, 3.5 * 24 * 60 * 60 * 1000),
    observedAt: new Date(NOW).toISOString(),
    sessionId: 'probe-1',
  });

  for (const [name, c] of [
    ['window in the reserve', capacity(90, 40)],
    ['week on pace to run out', capacity(40, 80)],
    ['both at once', capacity(90, 92)],
  ] as const) {
    test(`${name}: the strip carries the panel's own warning, the same words`, () => {
      const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: c }, PREFS);
      const strip = buildStripView(m, NOW);
      assert.ok(strip.capacityWarning, 'a warning shows in the sidebar without opening the panel');
      assert.deepStrictEqual(strip.capacityWarning, buildDispatchView(m, undefined, NOW).capacityWarning);
    });
  }

  for (const [name, c] of [
    ['neither running low', capacity(40, 40)],
    ['no reading', undefined],
  ] as const) {
    test(`${name}: no warning in the strip`, () => {
      const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity: c }, PREFS);
      assert.strictEqual(buildStripView(m, NOW).capacityWarning, undefined);
    });
  }
});

// bw-ajwn.6, docs/design/progress.md: dispatchTreeModel and dispatchStripModel must never disagree about the
// current phase/step text for the same bead -- both call the one shared `currentPhaseWord`.
suite('dispatchTreeModel & dispatchStripModel: current phase (bw-ajwn.6)', () => {
  test('the strip\'s word for a bead is exactly the phase fragment dispatchTreeModel\'s row description leads with', () => {
    const events = new Map([['bw-run', [phaseEvent('2026-10-09T23:56:00.000Z', 'green', { ac: 3, behavior: 2 })]]]);
    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, events }, PREFS);
    const stripWord = buildStripView(m).current.find((c) => c.id === 'bw-run')!.word;
    assert.strictEqual(stripWord, 'Green 3.2 · 4m');
    const treeDescription = allBeadNodes(m).find((n) => n.id === 'bw-run')!.description;
    assert.ok(treeDescription.startsWith(stripWord), `"${treeDescription}" should lead with "${stripWord}"`);
  });
});

suite('the sidebar strip: no session-cap readout (bw-hxxz)', () => {
  test('strip.tsx renders no "sessions" row or class', () => {
    const file = path.resolve(__dirname, '..', '..', '..', '..', 'webview', 'dispatch', 'strip.tsx');
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!/class="sessions"/.test(text), 'strip.tsx still renders a sessions row');
    assert.ok(!/codicon-server-process/.test(text), 'strip.tsx still renders the sessions icon');
  });
});

suite('the sidebar strip: no Start #1 button (bw-zqwg)', () => {
  const root = path.resolve(__dirname, '..', '..', '..', '..');
  const read = (...parts: string[]) => fs.readFileSync(path.join(root, ...parts), 'utf8');

  test('strip.tsx renders no Start #1 button, posts no `sling` and keeps no pending-start state', () => {
    const text = read('webview', 'dispatch', 'strip.tsx');
    assert.doesNotMatch(text, /Start #1/);
    assert.doesNotMatch(text, /type: 'sling'/);
    assert.doesNotMatch(text, /pendingSling|slingProgress|slingDone/);
  });

  test('the walkthrough points at a bead\'s own Start in its context menu, not the strip or the queue\'s #1', () => {
    const md = read('media', 'walkthrough', 'sling.md');
    assert.doesNotMatch(md, /Start #1|sidebar strip/);
    assert.match(md, /Start Bead…/);
    const pkg = JSON.parse(read('package.json'));
    const step = pkg.contributes.walkthroughs.find((w: { id: string }) => w.id === 'beadweaver.firstRun').steps.find((s: { id: string }) => s.id === 'beadweaver.firstRun.sling');
    assert.doesNotMatch(step.description, /startNext/);
    assert.deepStrictEqual(step.completionEvents, ['onCommand:beadweaver.launchBead', 'onCommand:beadweaver.startSessionBead']);
  });

  test('the spec pages no longer describe the button', () => {
    for (const file of ['dispatch-views.md', 'architecture.md']) {
      assert.doesNotMatch(read('docs', 'design', file), /Start #1/, file);
    }
  });
});

suite('the sidebar strip: no Open button (bw-qenv)', () => {
  const root = path.resolve(__dirname, '..', '..', '..', '..');
  const read = (...parts: string[]) => fs.readFileSync(path.join(root, ...parts), 'utf8');

  test('strip.tsx renders no text-button row and posts only `ready`, `search` and the open-panel icons (bw-zatx); its CSS keeps no .buttons or .secondary rule', () => {
    const text = read('webview', 'dispatch', 'strip.tsx');
    // `open` is posted only by the icon row (a VIEW_ENTRIES command) and the empty-store welcome's action (the model's
    // `welcome.action.command`, bw-thax.2), never with a bead id or a literal command.
    assert.deepStrictEqual(text.match(/type: 'open'[^}]*/g), ["type: 'open', command: e.command ", "type: 'open', command: welcome.action.command "]);
    assert.doesNotMatch(text, /class="buttons"|class="secondary"/);
    assert.doesNotMatch(read('webview', 'dispatch', 'strip.css'), /^\.buttons|^button\.secondary/m);
  });

  test('Dispatch stays reachable: openDispatch is in the view title for every beadweaver view and the palette', () => {
    const pkg = JSON.parse(read('package.json'));
    const title = pkg.contributes.menus['view/title'].find((m: { command: string; when: string }) => m.command === 'beadweaver.openDispatch' && m.when === 'view =~ /^beadweaver\\./');
    assert.ok(title, 'no view/title contribution for beadweaver.openDispatch on every beadweaver view');
    assert.ok(pkg.contributes.commands.some((c: { command: string }) => c.command === 'beadweaver.openDispatch'));
  });

  test('the walkthrough no longer points at the strip\'s Open button', () => {
    assert.doesNotMatch(read('media', 'walkthrough', 'dispatch.md'), /\*\*Open\*\*/);
  });
});

suite('the sidebar strip: none of the old six bar labels remain (bw-reme.4)', () => {
  // The six segment label strings the old hand-rolled bar used (`{ label: '...' }` in strip.tsx), not the bare
  // English words: "eligible" still appears in unrelated prose (dispatchStripModel.ts's own doc comment), so the
  // check matches each label as a quoted literal, the form it took as UI text.
  const OLD_LABELS = ['in session', 'held, no session', 'eligible', 'gated', 'blocked 1', 'blocked 2+'];

  test('neither strip.tsx nor the strip model carries a held/eligible/gated/blocked-1/blocked-2+/in-session label string', () => {
    const root = path.resolve(__dirname, '..', '..', '..', '..');
    const files = [path.join(root, 'webview', 'dispatch', 'strip.tsx'), path.join(root, 'src', 'views', 'dispatchStripModel.ts')];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      for (const label of OLD_LABELS) {
        const quoted = new RegExp(`['"]${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`);
        assert.ok(!quoted.test(text), `${path.relative(process.cwd(), file)} still has the label "${label}"`);
      }
    }
  });
});

suite('buildStripView: the capacity ask counts in "need you" (bw-yjdk.4 AC7)', () => {
  const resetISO = new Date(NOW + 2 * 60 * 60_000).toISOString();
  const ask: CapacityAsk = { period: 'week', key: `week:${resetISO}`, resetISO, waiting: 4, costUnknown: true, text: 'The week is already past the user’s reserve.' };

  test('the strip text carries the ask in its need-you count, the same number as the sidebar group', () => {
    const m = model();
    const need = activeBeadsNeedsYouCount(m, [], undefined, ask);
    assert.strictEqual(need, activeBeadsNeedsYouCount(m) + 1);
    assert.match(buildStripView(m, NOW, need).text, new RegExp(`· ${need} need the user ·`));
  });
});
