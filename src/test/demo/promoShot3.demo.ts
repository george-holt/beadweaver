/**
 * Promo capture shot 3 (bw-vzhd.13, rev 2 bw-vzhd.22): "20 beads. One afternoon. (Sped up.)" -- a batch of
 * independent ready beads dispatched together, each running through to merged, real-time (the time-lapse speed-up
 * itself is a Remotion footage effect applied in post, bw-vzhd.4; this shot only has to produce the real merged
 * events for it to speed through). Rev 2: the Now tab is on screen and its Landed column fills, and every bead lands
 * through the human's Merge on its decision screen as it becomes ready (promoUi.ts mergeOnDecisionScreen) -- never
 * by itself, since agents do not merge. Driven by scripts/demo/promo/shot3.js through the real extension host.
 */

import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { autoAcceptDispatchPolicy, suppressNotificationToasts } from './promoDialogs';
import { mergeOnDecisionScreen, nowColumnText, showNowTab } from './promoUi';

interface Shown {
  status: string;
  labels?: string[];
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { labelsOf, hasStateTo, show, until } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  labelsOf(cwd: string, ids: string[]): Promise<Map<string, string[]>>;
  hasStateTo(cwd: string, id: string, to: string): Promise<boolean>;
  show(cwd: string, id: string): Promise<Shown>;
  until(what: string, pred: () => boolean | Promise<boolean>, ms?: number): Promise<void>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string, ids?: string[]): Promise<Array<{ t: number; kind: string; beadId: string }>>;
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertShotEvents } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'shot-requirements.js')) as {
  assertShotEvents(shot: number, events: Array<{ kind: string; beadId: string }>, opts?: { merged?: number }): Record<string, number>;
};

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const IDS: string[] = JSON.parse(process.env.BW_PROMO_IDS ?? '[]');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('Promo capture shot 3: a batch of independent beads dispatched together, each merged (bw-vzhd.13)', function () {
  // The full 20-bead default took ~21 minutes end to end on this dev machine (observed directly): slinging/
  // verifying/merging 20 beads, plus exporting every one of the "complex" scenario's own ~109 beads' comments at
  // the end (export-events.js reads the whole workspace, not just this shot's own ids). Rev 2 adds a decision screen
  // per bead, opened and clicked as each one becomes ready; 40 minutes gives headroom.
  this.timeout(40 * 60_000);

  test('slings every bead in the batch and lands each through its decision screen as it becomes ready, filling Landed', async () => {
    assert.ok(DEMO && OUT && IDS.length >= 2, 'run through scripts/demo/promo/shot3.js');
    const scenarioStart = new Date().toISOString();

    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();
    suppressNotificationToasts();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(1500);

    const capture = maybeStartCapture(OUT);

    await showNowTab();
    await sleep(1500);

    // Not awaited: a batch sling launches one bead at a time, and waiting for the last launch before landing the first
    // left the first bead ready and idle for most of the take (bw-vzhd.14). Land each as soon as it is ready, the way a
    // human working the Now tab would, while the rest are still launching: Landed fills over the shot.
    const slung = vscode.commands.executeCommand('beadweaver.startBatch', IDS);
    const clicked = new Set<string>();
    const end = Date.now() + 25 * 60_000;
    while (clicked.size < IDS.length) {
      assert.ok(Date.now() < end, `timed out with ${clicked.size} of ${IDS.length} beads landed through their decision screen`);
      // One bd call a pass for every bead's labels, then a pause (bw-vzhd.14): bead-by-bead polling with no pause was
      // a bd process after another, each taking the store in turn, which slowed the product's own bd calls.
      const labels = await labelsOf(DEMO, IDS.filter((x) => !clicked.has(x)));
      for (const [id, l] of labels) {
        assert.ok(!l.includes('dispatch-failed'), `${id}: the scripted session should hand off done, not fail verify`);
        if (l.includes('dispatch-needs-merge')) {
          await mergeOnDecisionScreen(id, 800);
          clicked.add(id);
          await showNowTab();
        }
      }
      await sleep(2000);
    }
    await slung;
    for (const id of IDS) {
      await until(`${id} closed`, async () => (await show(DEMO, id)).status === 'closed');
    }
    // The merged-state event lands a little after each bead closes; wait for it directly (see shot 2).
    for (const id of IDS) {
      await until(`${id}'s merged event is recorded`, () => hasStateTo(DEMO, id, 'merged'), 60_000);
    }
    await showNowTab();
    // Closes in quick succession: give the store time to read them all back before judging the column.
    let landed = '';
    await until('every bead in the Now tab\'s Landed column', async () => {
      landed = await nowColumnText('landed');
      return IDS.every((id) => landed.includes(id));
    }, 3 * 60_000).catch((err: Error) => {
      throw new Error(`${err.message}; missing ${JSON.stringify(IDS.filter((id) => !landed.includes(id)))}; the column read:\n${landed}`);
    });
    await sleep(3000); // hold on the filled Landed column for the footage

    const events = await finish(OUT, capture, DEMO, scenarioStart, IDS);
    assertShotEvents(3, events, { merged: IDS.length });
  });
});
