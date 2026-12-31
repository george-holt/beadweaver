/**
 * bw-czcn.5: the before and after player on the decision page, in a real extension host: driven by
 * scripts/demo/run-decision-recording-demo.js. The sample recording is made here: a small "epic lane" scene is drawn in
 * a webview, captured frame by frame at its own size, and encoded with the shared recorder, with the header drawn over
 * itself in `before` and fixed in `after`. The real DecisionPanel then opens a fixture bead whose media folder (inside
 * the isolated demo workspace) holds that recording. At 1600 and 2600 wide it reads back, from the webview's own DOM,
 * how large each recording is drawn and how they are arranged, that both play, and that a criterion's play button moves
 * both. Writes screenshots and README.md to BW_DEMO_OUT.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
import { DecisionActions, DecisionPanel } from '../../views/decisionPanel';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { encode } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'recorder.js')) as {
  encode(spec: { output: string; frames: { dir: string; fps: number } }): void;
};

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const DEMO = process.env.BW_DEMO_PATH ?? '';
const ID = 'bw-demo-recording';
const REPO = path.join(DEMO, '.bw-czcn5-repo');
const MEDIA = path.join(REPO, '.beads', 'bw-media', ID, 'recording');
const WIDTH = 940;
const HEIGHT = 300;
const FPS = 4;
const SECONDS = 8;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

async function targets(): Promise<Target[]> {
  return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];
}

/** A DevTools-protocol connection that stays open: a viewport override lasts only as long as the session that set it. */
async function connect(t: Target): Promise<{ send(method: string, params?: Record<string, unknown>): Promise<any>; close(): void }> {
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(t.webSocketDebuggerUrl);
  const waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  let next = 0;
  ws.onmessage = (e: { data: string }) => {
    const m = JSON.parse(e.data);
    const w = waiting.get(m.id);
    if (w) {
      waiting.delete(m.id);
      m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result);
    }
  };
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('DevTools socket failed'));
  });
  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++next;
        waiting.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      }),
    close: () => ws.close(),
  };
}

let workbench: Awaited<ReturnType<typeof connect>>;

const resize = async (width: number, height: number): Promise<void> => {
  await workbench.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(2500);
};

/** Evaluates `body` (a function body over `d`, the page's document) in the webview frame whose page holds `marker`. */
async function inPanel<T>(marker: string, body: string): Promise<T> {
  const expression = `(() => {
    const f = document.querySelector('iframe#active-frame');
    const d = f ? f.contentDocument : document;
    if (!d || !d.body || !d.body.innerHTML.includes(${JSON.stringify(marker)})) return null;
    ${body}
  })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url) && x.webSocketDebuggerUrl)) {
    let session: Awaited<ReturnType<typeof connect>> | undefined;
    try {
      session = await connect(t);
      const r = await session.send('Runtime.evaluate', { expression, returnByValue: true });
      if (r.result?.value !== null && r.result?.value !== undefined) {
        return r.result.value as T;
      }
    } catch {
      // a frame that went away or is not a webview: try the next
    } finally {
      session?.close();
    }
  }
  throw new Error(`no webview frame holds "${marker}"`);
}

// ---------------------------------------------------------------------------------------------------- the recording

const scene = (): string => `<!DOCTYPE html><html><head><style>
  html, body { margin: 0; padding: 0; overflow: hidden; }
  #s { position: relative; width: ${WIDTH}px; height: ${HEIGHT}px; background: #1f1f1f; color: #ccc; font: 13px/1.4 "Segoe UI", sans-serif; }
  .lane { position: absolute; left: 20px; top: 18px; width: 460px; height: 264px; background: #181818; border: 1px solid #3c3c3c; border-radius: 6px; }
  .head { position: relative; height: 40px; display: flex; gap: 8px; align-items: center; padding: 0 10px; white-space: nowrap; border-bottom: 1px solid #2b2b2b; }
  .title { font-size: 15px; font-weight: 600; color: #fff; }
  .before .done { position: absolute; left: 60px; }
  .card { margin: 10px 12px; height: 56px; border: 1px solid #3c3c3c; border-radius: 5px; background: #252526; padding: 8px 10px; }
  .clock { position: absolute; right: 24px; top: 24px; font-size: 22px; }
</style></head><body><div id="s">
  <div class="lane"><div class="head"><span class="title">Greeting engine</span><span class="done">2 / 8 done</span></div>
    <div class="card">demo-eng.1 Greeting templates per locale</div><div class="card">demo-eng.2 Pick a greeting by time of day</div></div>
  <div class="clock"></div>
</div><script>
  window.addEventListener('message', (e) => {
    document.getElementById('s').className = e.data.variant;
    document.querySelector('.clock').textContent = e.data.variant + ' ' + e.data.t.toFixed(2) + 's';
  });
</script></body></html>`;

async function record(): Promise<void> {
  fs.mkdirSync(MEDIA, { recursive: true });
  const panel = vscode.window.createWebviewPanel('bw-czcn5-scene', 'scene', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
  panel.webview.html = scene();
  await sleep(2500);
  const rect = (
    await workbench.send('Runtime.evaluate', {
      expression: `(() => { const f = [...document.querySelectorAll('iframe.webview')].find((x) => x.getBoundingClientRect().width > 0); const r = f.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width }; })()`,
      returnByValue: true,
    })
  ).result.value as { x: number; y: number; width: number };
  assert.ok(rect.width >= WIDTH, `the scene's editor is ${rect.width}px wide, narrower than the ${WIDTH}px to record`);
  for (const variant of ['before', 'after']) {
    const frames = fs.mkdtempSync(path.join(DEMO, `.frames-${variant}-`));
    for (let i = 0; i < SECONDS * FPS; i++) {
      await panel.webview.postMessage({ variant, t: i / FPS });
      await sleep(60);
      const { data } = await workbench.send('Page.captureScreenshot', { format: 'png', clip: { x: rect.x, y: rect.y, width: WIDTH, height: HEIGHT, scale: 1 } });
      fs.writeFileSync(path.join(frames, `${String(i).padStart(5, '0')}.png`), Buffer.from(data, 'base64'));
    }
    encode({ output: path.join(MEDIA, `${variant}.mp4`), frames: { dir: frames, fps: FPS } });
    fs.rmSync(frames, { recursive: true, force: true });
  }
  fs.writeFileSync(
    path.join(MEDIA, 'chapters.json'),
    JSON.stringify({ width: WIDTH, height: HEIGHT, chapters: [{ criterion: 1, start: 0, end: 4, before: true }, { criterion: 3, start: 4, end: 8, before: true }] }),
  );
  panel.dispose();
}

// ---------------------------------------------------------------------------------------------------- the bead

function bead(): Issue {
  const evidence = [
    { criterion: 1, met: true, evidence: 'The header test passes', check: { command: 'npm test', exit: 0 } },
    { criterion: 2, met: true, evidence: 'The docs page says so (docs/notes.md)' },
    { criterion: 3, met: true, evidence: 'Screenshots taken', review: 'The title and "2 / 8 done" can each be read in the after recording.' },
  ];
  return {
    id: ID,
    title: "A narrow epic lane's header draws its count over its title",
    status: 'in_progress',
    priority: 2,
    issueType: 'task',
    dependencies: [],
    labels: ['dispatch-needs-merge'],
    acceptanceCriteria:
      '1. In a lane one card wide, nothing in the header is drawn over anything else.\n2. The rule is written in the spec page.\n3. [review] Can the title and count be read? Yes if both are legible. No if not.',
    metadata: { git_worktree_path: REPO, ac_evidence: JSON.stringify(evidence), summary: 'The narrow header no longer draws the count over the title.', outcome: 'done' },
  };
}

const refuse = async () => {
  throw new Error('demo: no actions');
};
const noActions = { merge: refuse, reject: refuse, acceptAndDefer: refuse, showSession: refuse, setAside: refuse } as unknown as DecisionActions;

// ---------------------------------------------------------------------------------------------------- the readback

interface Player {
  label: string;
  panes: Array<{ which: string; drawn: number; top: number; left: number; videoWidth: number; videoHeight: number; time: number }>;
  highlighted: string[];
}

const PLAYER = `
  const panes = [...d.querySelectorAll('.rv-pane')];
  return {
    label: d.querySelector('.rv-label').textContent,
    panes: panes.map((p) => { const v = p.querySelector('video'); return { which: p.dataset.which, drawn: v.clientWidth, top: p.offsetTop, left: p.offsetLeft, videoWidth: v.videoWidth, videoHeight: v.videoHeight, time: v.currentTime }; }),
    highlighted: [...d.querySelectorAll('.rv-item.current .ac-n')].map((e) => e.textContent),
  };`;

const player = (): Promise<Player> => inPanel<Player>('rv-player', PLAYER);
const click = (selector: string): Promise<boolean> => inPanel('rv-player', `d.querySelector(${JSON.stringify(selector)}).click(); return true;`);

const steps: Array<{ title: string; name: string; readback: unknown }> = [];

async function shot(title: string, name: string, readback: unknown): Promise<void> {
  await inPanel('rv-player', `d.querySelector('.review-block').scrollIntoView({ block: 'start' }); return true;`);
  await sleep(800);
  const { data } = await workbench.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
  steps.push({ title, name, readback });
}

suite('bw-czcn.5: the decision page opens For review with the before and after recording', function () {
  suiteSetup(async function () {
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    assert.ok(DEMO, 'BW_DEMO_PATH is not set');
    fs.mkdirSync(OUT, { recursive: true });
    const page = (await targets()).find((t) => t.type === 'page' && /workbench/.test(t.url));
    assert.ok(page, 'no workbench page on the debugging port');
    workbench = await connect(page);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await resize(1600, 1100);
    await record();
    DecisionPanel.show(ID, { backend: { show: async () => bead() }, actions: noActions, report: () => undefined, repoRoot: () => REPO }, new vscode.EventEmitter<void>().event);
    await sleep(5000);
  });

  suiteTeardown(() => {
    workbench?.close();
    const md = [
      '# bw-czcn.5: review a change by watching it',
      '',
      'Captured by `npm run demo:decision-recording`: the real `DecisionPanel` in a downloaded VS Code, on a fixture bead whose media folder holds a before and after recording made by the same run.',
      '',
      ...steps.flatMap((s) => [`## ${s.title}`, '', `![${s.title}](${s.name}.png)`, '', '```', JSON.stringify(s.readback, null, 2), '```', '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'README.md'), md);
  });

  test('at 1600 wide each recording is drawn at the size it was recorded, before above after', async () => {
    const p = await player();
    await shot('1600 wide', '1600-wide', p);
    assert.strictEqual(p.label, 'Shown at the size it was recorded, before above after');
    assert.deepStrictEqual(p.panes.map((x) => x.which), ['before', 'after']);
    assert.ok(p.panes.every((x) => x.drawn === WIDTH), `drawn at ${p.panes.map((x) => x.drawn)}`);
    assert.ok(p.panes[1].top > p.panes[0].top);
  });

  test('both recordings play', async () => {
    const start = await player();
    assert.ok(start.panes.every((x) => x.videoWidth === WIDTH && x.videoHeight === HEIGHT), `video sizes ${JSON.stringify(start.panes)}`);
    await click('.rv-toggle');
    await sleep(1500);
    const playing = await player();
    assert.ok(playing.panes.every((x, i) => x.time > start.panes[i].time + 0.5), `times ${start.panes.map((x) => x.time)} then ${playing.panes.map((x) => x.time)}`);
    await click('.rv-toggle');
  });

  test("a criterion's play button moves both recordings to its clip", async () => {
    for (const [chapter, from, criterion] of [[1, 4, '#3 [review]'], [0, 0, '#1']] as const) {
      await click(`.rv-play[data-chapter="${chapter}"]`);
      await sleep(700);
      const p = await player();
      assert.ok(p.panes.every((x) => x.time >= from && x.time < from + 2.5), `criterion ${criterion}: times ${p.panes.map((x) => x.time)}`);
      assert.deepStrictEqual(p.highlighted, [criterion]);
      await click('.rv-toggle');
      if (chapter === 1) {
        await shot("A criterion's play button: both recordings at its clip", 'criterion-3', await player());
      }
    }
  });

  test('at 2600 wide the two are side by side at the size they were recorded', async () => {
    await resize(2600, 1400);
    const p = await player();
    await shot('2600 wide', '2600-wide', p);
    assert.strictEqual(p.label, 'Shown at the size it was recorded, side by side');
    assert.ok(p.panes.every((x) => x.drawn === WIDTH), `drawn at ${p.panes.map((x) => x.drawn)}`);
    assert.strictEqual(p.panes[0].top, p.panes[1].top);
    assert.ok(p.panes[1].left > p.panes[0].left);
  });
});
