/**
 * Promo capture shot 4 (bw-vzhd.13): "Look up only when an agent asks." A dispatched bead whose scripted session
 * asks a question (BW_FAKE_ASK, the same knob src/test/integration/sessionEndChain.test.ts uses) instead of
 * building, so it lands in Needs you. Driven by scripts/demo/promo/shot4.js through the real extension host.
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
const { hasLabel, hasEventKind, until } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  hasLabel(cwd: string, id: string, label: string): Promise<boolean>;
  hasEventKind(cwd: string, id: string, kind: string): Promise<boolean>;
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

suite('Promo capture shot 4: a dispatched bead asks a question and lands in Needs you (bw-vzhd.13)', function () {
  this.timeout(8 * 60_000);

  test('slings one bead configured to ask (BW_FAKE_ASK) and waits for dispatch-needs-input', async () => {
    assert.ok(DEMO && OUT && BEAD, 'run through scripts/demo/promo/shot4.js');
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

    await vscode.commands.executeCommand('beadweaver.slingBatch', [BEAD]);
    // 6 minutes, not the 3-minute default: the "complex" scenario workspace has grown (dispatch/verify derivation
    // over ~100 beads is measurably slower than a small fixture, observed directly on a loaded dev machine).
    await until(`${BEAD} needs input`, async () => hasLabel(DEMO, BEAD, 'dispatch-needs-input'), 6 * 60_000);
    await until(`${BEAD}'s needs-input state event is recorded`, () => hasEventKind(DEMO, BEAD, 'state'), 60_000);

    const events = await finish(OUT, capture, DEMO, scenarioStart);
    const kinds = events.filter((e) => e.beadId === BEAD).map((e) => e.kind);
    assert.ok(kinds.includes('needs-input'), `expected a needs-input event for ${BEAD}; got ${JSON.stringify(kinds)}`);
  });
});
