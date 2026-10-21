/**
 * Promo capture shot 3 (bw-vzhd.13): "20 beads. One afternoon. (Sped up.)" -- a batch of independent ready beads
 * dispatched together, each running through to merged, real-time (the time-lapse speed-up itself is a Remotion
 * footage effect applied in post, bw-vzhd.4; this shot only has to produce the real merged events for it to speed
 * through). Driven by scripts/demo/promo/shot3.js through the real extension host, the same mechanism shot 2 uses.
 */

import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { autoAcceptDispatchPolicy, suppressNotificationToasts } from './promoDialogs';

interface Shown {
  status: string;
  labels?: string[];
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { hasLabel, hasStateTo, show, until } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  hasLabel(cwd: string, id: string, label: string): Promise<boolean>;
  hasStateTo(cwd: string, id: string, to: string): Promise<boolean>;
  show(cwd: string, id: string): Promise<Shown>;
  until(what: string, pred: () => boolean | Promise<boolean>, ms?: number): Promise<void>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string): Promise<Array<{ t: number; kind: string; beadId: string }>>;
};

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const IDS: string[] = JSON.parse(process.env.BW_PROMO_IDS ?? '[]');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function allHaveLabel(ids: string[], label: string): Promise<boolean> {
  const flags = await Promise.all(ids.map((id) => hasLabel(DEMO, id, label)));
  return flags.every(Boolean);
}

suite('Promo capture shot 3: a batch of independent beads dispatched together, each merged (bw-vzhd.13)', function () {
  // The full 20-bead default took ~21 minutes end to end on this dev machine (observed directly): slinging/
  // verifying/merging 20 beads, plus exporting every one of the "complex" scenario's own ~109 beads' comments at
  // the end (export-events.js reads the whole workspace, not just this shot's own ids). 30 minutes gives headroom.
  this.timeout(30 * 60_000);

  test('slings every bead in the batch and merges each once it is ready', async () => {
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

    await vscode.commands.executeCommand('beadweaver.showDispatchGraph');
    await sleep(1500);

    await vscode.commands.executeCommand('beadweaver.slingBatch', IDS);
    await until(`every one of ${IDS.length} beads ready to merge`, () => allHaveLabel(IDS, 'dispatch-needs-merge'), 15 * 60_000);
    for (const id of IDS) {
      assert.ok(!(await hasLabel(DEMO, id, 'dispatch-failed')), `${id}: the scripted session should hand off done, not fail verify`);
    }

    for (const id of IDS) {
      await vscode.commands.executeCommand('beadweaver.mergeBead', id);
    }
    for (const id of IDS) {
      await until(`${id} closed`, async () => (await show(DEMO, id)).status === 'closed');
    }
    // The merged-state event lands a little after each bead closes; wait for it directly (see shot 2).
    for (const id of IDS) {
      await until(`${id}'s merged event is recorded`, () => hasStateTo(DEMO, id, 'merged'), 60_000);
    }

    const events = await finish(OUT, capture, DEMO, scenarioStart);
    const merged = events.filter((e) => e.kind === 'merged' && IDS.includes(e.beadId));
    assert.ok(merged.length >= IDS.length, `expected >= ${IDS.length} merged events; got ${merged.length}`);
  });
});
