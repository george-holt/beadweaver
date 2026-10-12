import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { buildStripView } from '../../../views/dispatchStripModel';
import { LIVE_SESSIONS, NOW, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = () => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);

suite('buildStripView: the sidebar dispatch strip (bw-reme.4: the shared 7-state bar)', () => {
  test('its state bar is the panel view’s own (same groups, order and counts as DispatchView.stateBar)', () => {
    const m = model();
    const panel = buildDispatchView(m, undefined);
    const strip = buildStripView(m);
    assert.deepStrictEqual(strip.stateBar, panel.stateBar);
    assert.deepStrictEqual(strip.slots, panel.slots);
  });

  test('the text line is "n/cap sessions · n need you · n ready", using the bar’s own group counts', () => {
    const m = model();
    const { stateBar, slots } = buildDispatchView(m, undefined);
    const strip = buildStripView(m);
    const need = stateBar.find((s) => s.group === 'you')!.count;
    const ready = stateBar.find((s) => s.group === 'ready')!.count;
    assert.strictEqual(strip.text, `${slots.used}/${slots.cap} sessions · ${need} need you · ${ready} ready`);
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
    assert.strictEqual(strip.text, '0/3 sessions · 0 need you · 0 ready');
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
