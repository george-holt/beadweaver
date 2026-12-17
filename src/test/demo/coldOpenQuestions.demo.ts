/**
 * The cold-open film's second shot (docs/demos/cold-open, bw-ysqd): the agent's two questions, answered, in a terminal drawn
 * large enough to read at the film's one framing (a 1.4x crop; the explainer's take of this exchange is small type in the
 * window's corner, which its follow camera zooms to 1.6x). The scripted session (scripts/demo/explainer/spec-chat.js, a stand-in
 * for Claude Code) is played stage by stage on a timer: nothing is clicked, so there is no pointer log.
 *
 * Driven by `npm run demo:cold-open-spec -- --scene questions` through the promo rig.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { TITLE_BAR_HIDDEN, inPage, until } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string, ids?: string[]): Promise<unknown[]>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const spec = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'explainer', 'spec.js')) as {
  QUESTIONS: Array<{ header: string; question: string; options: string[]; answers: string[] }>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { STAGE } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'explainer', 'spec-chat.js')) as {
  STAGE: Record<'request' | 'askPlatform' | 'answerPlatform' | 'askFeatures' | 'answerGreet' | 'answerLanguage' | 'answerGoodbye', number>;
};

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const RECORD = process.env.BW_PROMO_RECORD === '1';
const NODE = process.env.BW_EXPLAINER_NODE ?? '';
const SPEC_CHAT = process.env.BW_EXPLAINER_SPEC_CHAT ?? '';
const STAGE_FILE = process.env.BW_EXPLAINER_STAGE_FILE ?? '';
/** Seconds the finished exchange is held. */
const HOLD = Number(process.env.BW_COLD_OPEN_HOLD ?? '3');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const terminalTexts = (): Promise<string[]> =>
  inPage<string[]>(`[...document.querySelectorAll('.xterm-rows')].map((r) => [...r.children].map((c) => c.textContent).join('\\n'))`);

suite('Cold open, shot 2: the agent asks its questions and they are answered (bw-ysqd)', function () {
  this.timeout(5 * 60_000);

  test('the request, the platform question answered, the features question answered, on a timer', async () => {
    assert.ok(DEMO && OUT && NODE && SPEC_CHAT && STAGE_FILE, 'run through scripts/demo/cold-open/record.js --scene questions');
    const scenarioStart = new Date().toISOString();
    const evidence: Record<string, unknown> = {};

    await vscode.commands.executeCommand('workbench.action.closeAllEditors'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await sleep(1500);
    evidence.titleBar = await inPage<boolean>(TITLE_BAR_HIDDEN);
    assert.strictEqual(evidence.titleBar, true, 'the page draws no title bar: the window title is not in the picture');

    const stage = (n: number): void => fs.writeFileSync(STAGE_FILE, String(n));
    const shown = async (text: string): Promise<string> => {
      let screen = '';
      await until(`"${text}" on screen`, async () => {
        screen = (await terminalTexts()).find((t) => t.includes(text)) ?? '';
        return screen !== '';
      }, 60_000);
      return screen;
    };
    const chat = vscode.window.createTerminal({ name: 'claude', shellPath: NODE, shellArgs: [SPEC_CHAT, DEMO, '--stages', STAGE_FILE], cwd: DEMO, location: { viewColumn: vscode.ViewColumn.One } });
    await chat.processId;
    await shown('Claude Code');

    const pace = RECORD ? 1 : 0.1;
    const capture = maybeStartCapture(OUT);
    await sleep(800 * pace);
    stage(STAGE.request);
    await shown('Pondering');
    const [platform, features] = spec.QUESTIONS;
    await sleep(1500 * pace);
    stage(STAGE.askPlatform);
    await shown(platform.question);
    await sleep(1500 * pace);
    stage(STAGE.answerPlatform);
    await until(`${platform.answers[0]} taken`, async () => (await terminalTexts()).some((t) => t.includes(`${platform.header} ✔`)), 30_000);
    await sleep(1000 * pace);
    stage(STAGE.askFeatures);
    await shown(features.question);
    await sleep(1500 * pace);
    stage(STAGE.answerGreet);
    await until(`${features.answers[0]} ticked`, async () => (await terminalTexts()).some((t) => t.includes(`[✔] ${features.answers[0]}`)), 30_000);
    const firstTick = Date.now(); // where the film cuts this recording (beats.json, scripts/demo/cold-open/plan.js footageTimes)
    await sleep(700 * pace);
    stage(STAGE.answerLanguage);
    await sleep(700 * pace);
    stage(STAGE.answerGoodbye);
    const screen = await shown("Answered Claude's questions:");
    assert.ok(screen.replace(/\s+/g, ' ').includes(`→ ${features.answers.join(', ')}`), `${features.answers.join(', ')} answered:\n${screen}`);
    evidence.questions = screen;
    await sleep(HOLD * 1000 * pace);

    await finish(OUT, capture, DEMO, scenarioStart, []);
    chat.dispose();
    const meta = path.join(OUT, 'recording-meta.json'); // written by finish when recording
    const startedAt = RECORD ? (JSON.parse(fs.readFileSync(meta, 'utf8')) as { startedAt: string }).startedAt : scenarioStart;
    fs.writeFileSync(path.join(OUT, 'beats.json'), `${JSON.stringify({ version: 1, beats: [{ name: 'first-tick', t: (firstTick - Date.parse(startedAt)) / 1000 }] }, null, 2)}\n`);
    fs.writeFileSync(path.join(OUT, 'cold-open-questions.json'), `${JSON.stringify(evidence, null, 2)}\n`);
  });
});
