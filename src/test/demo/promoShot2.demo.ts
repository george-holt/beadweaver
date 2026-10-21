/**
 * Promo capture shot 2 (bw-vzhd.13): "Your backlog, as a graph" -- the dependency graph reveal -- then "Dispatch a
 * bead. A Claude session claims it, builds it, tests it, merges it." Driven by scripts/demo/promo/shot2.js through
 * the real extension host (`beadweaver.showDispatchGraph`/`slingBatch`/`mergeBead`, no webdriver/clicking, the same
 * mechanism src/test/demo/mergeCleanup.demo.ts already uses), against the "complex" bw-demo scenario plus one extra
 * ready bead (BW_PROMO_BEAD) scripts/demo/promo/fixtures.js seeds.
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
const BEAD = process.env.BW_PROMO_BEAD ?? '';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('Promo capture shot 2: graph reveal, then dispatch one bead through to merged (bw-vzhd.13)', function () {
  this.timeout(10 * 60_000);

  test('shows the dispatch graph, slings one bead, and merges it once it is ready', async () => {
    assert.ok(DEMO && OUT && BEAD, 'run through scripts/demo/promo/shot2.js');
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
    await sleep(2500); // let the graph reveal settle before anything else happens on screen

    await vscode.commands.executeCommand('beadweaver.slingBatch', [BEAD]);
    // 6 minutes, not the 3-minute default: the "complex" scenario workspace has grown (dispatch/verify derivation
    // over ~100 beads is measurably slower than a small fixture, observed directly on a loaded dev machine).
    await until(`${BEAD} ready to merge`, async () => hasLabel(DEMO, BEAD, 'dispatch-needs-merge'), 6 * 60_000);
    assert.ok(!(await hasLabel(DEMO, BEAD, 'dispatch-failed')), 'the scripted session should hand off done, not fail verify');

    await vscode.commands.executeCommand('beadweaver.mergeBead', BEAD);
    await until(`${BEAD} closed`, async () => (await show(DEMO, BEAD)).status === 'closed');
    // The merged-state event is recorded a little after the bead closes (its own bd write); wait for it directly
    // rather than a fixed sleep, so a slower bd/dolt round trip never flakes this on a loaded machine.
    await until(`${BEAD}'s merged event is recorded`, () => hasStateTo(DEMO, BEAD, 'merged'), 60_000);

    const events = await finish(OUT, capture, DEMO, scenarioStart);
    const kinds = events.filter((e) => e.beadId === BEAD).map((e) => e.kind);
    assert.ok(kinds.includes('dispatched'), `expected a dispatched event for ${BEAD}; got ${JSON.stringify(kinds)}`);
    assert.ok(kinds.includes('merged'), `expected a merged event for ${BEAD}; got ${JSON.stringify(kinds)}`);
    assert.ok(kinds.indexOf('dispatched') < kinds.lastIndexOf('merged'), 'dispatched comes before merged');
  });
});
