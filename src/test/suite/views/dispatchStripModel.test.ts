import * as assert from 'assert';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { buildStripView } from '../../../views/dispatchStripModel';
import { LIVE_SESSIONS, NOW, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = () => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);

suite('buildStripView: the sidebar dispatch strip', () => {
  test('its bar and slots are the panel view’s own (the same counts as the dispatch bar)', () => {
    const m = model();
    const panel = buildDispatchView(m, undefined);
    const strip = buildStripView(m);
    assert.deepStrictEqual(strip.bar, panel.bar);
    assert.deepStrictEqual(strip.slots, panel.slots);
  });

  test('the text line is "n/cap sessions · n held · n eligible"', () => {
    const m = model();
    const { bar, slots } = buildDispatchView(m, undefined);
    const strip = buildStripView(m);
    assert.strictEqual(strip.text, `${slots.used}/${slots.cap} sessions · ${bar.heldNoSession} held · ${bar.eligible} eligible`);
  });

  test('the Sling button names the top-ranked bead, the one slingNext launches', () => {
    const m = model();
    assert.ok(m.queue.length > 0, 'the fixture has an eligible bead');
    assert.strictEqual(buildStripView(m).next, m.queue[0]);
  });

  test('with nothing eligible there is no next bead', () => {
    const empty = deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS);
    const strip = buildStripView(empty);
    assert.strictEqual(strip.next, undefined);
    assert.strictEqual(strip.text, '0/3 sessions · 0 held · 0 eligible');
  });
});
