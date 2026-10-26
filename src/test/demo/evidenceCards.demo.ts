/**
 * The decision screen's per-criterion evidence cards (bw-msxj.14), seen in a real extension host: driven by
 * scripts/demo/run-evidence-cards-demo.js. The real DecisionPanel opens a fixture bead whose worktree is a folder
 * inside the isolated demo workspace (so the webview may load its files), carrying ac_evidence with points, a check,
 * media and a [review] pointer, and verify metadata with runs. Each shot is read back from the webview's own DOM
 * (card count, bullets, check line, the inline image actually decoded) before it is taken. Writes
 * docs/demos/bw-msxj.14/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
import { DecisionActions, DecisionPanel } from '../../views/decisionPanel';

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const DEMO = process.env.BW_DEMO_PATH ?? '';
const ID = 'bw-demo';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

async function targets(): Promise<Target[]> {
  return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];
}

/** One DevTools-protocol call against `target` (the workbench page by default); same mechanism as formBaseline.demo.ts. */
async function cdp(method: string, params: Record<string, unknown> = {}, target?: Target): Promise<any> {
  const t = target ?? (await targets()).find((x) => x.type === 'page' && /workbench/.test(x.url));
  assert.ok(t, 'no workbench page on the debugging port');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(t.webSocketDebuggerUrl);
  const result = await new Promise<any>((resolve, reject) => {
    ws.onerror = () => reject(new Error('DevTools socket failed'));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (e: { data: string }) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) {
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    };
  });
  ws.close();
  return result;
}

/** Evaluates `body` (a function body over `d`, the page's document) in the webview frame whose page holds `marker`. */
async function inPanel<T>(marker: string, body: string): Promise<T> {
  const expression = `(() => {
    const f = document.querySelector('iframe#active-frame');
    const d = f ? f.contentDocument : document;
    if (!d || !d.body || !d.body.innerHTML.includes(${JSON.stringify(marker)})) return null;
    ${body}
  })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url) && x.webSocketDebuggerUrl)) {
    try {
      const r = await cdp('Runtime.evaluate', { expression, returnByValue: true }, t);
      if (r.result?.value !== null && r.result?.value !== undefined) {
        return r.result.value as T;
      }
    } catch {
      // a frame that went away or is not a webview: try the next
    }
  }
  throw new Error(`no webview frame holds "${marker}"`);
}

const DIAGRAM = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="120" viewBox="0 0 360 120">
<rect width="360" height="120" fill="#1e1e1e"/>
<text x="12" y="22" fill="#ccc" font-family="sans-serif" font-size="13">npm test, passing per run</text>
<rect x="12" y="34" width="300" height="20" fill="#3fb950"/><text x="318" y="49" fill="#ccc" font-family="sans-serif" font-size="12">3261</text>
<rect x="12" y="64" width="292" height="20" fill="#3fb950"/><text x="310" y="79" fill="#ccc" font-family="sans-serif" font-size="12">3235</text>
<text x="12" y="108" fill="#888" font-family="sans-serif" font-size="11">this branch / main</text>
</svg>`;

/** A worktree folder inside the demo workspace holding the media the evidence names. */
function fixtureWorktree(): string {
  const wt = path.join(DEMO, '.bw-msxj14-fixture');
  const demos = path.join(wt, 'docs', 'demos', ID);
  fs.mkdirSync(demos, { recursive: true });
  fs.mkdirSync(path.join(wt, 'src', 'views'), { recursive: true });
  fs.writeFileSync(path.join(wt, 'src', 'views', 'greeting.ts'), 'export const greet = () => "hi";\n');
  // A real picture for the [review] criterion: bw-gswv's capture of the ask form about the --quiet flag.
  fs.copyFileSync(path.resolve(__dirname, '../../../docs/demos/bw-gswv/screenshots/02-ask-form.png'), path.join(demos, 'quiet-flag.png'));
  fs.writeFileSync(path.join(demos, 'passing.svg'), DIAGRAM);
  return wt;
}

function fixtureBead(worktree: string): Issue {
  const evidence = [
    {
      criterion: 1,
      met: true,
      evidence: 'npm test: the --quiet suite passes',
      points: ['`--quiet` suppresses the greeting (src/views/greeting.ts:1)', 'warnings and errors still print', 'no flag: output unchanged'],
      check: { command: 'npm test', exit: 0 },
      media: [`docs/demos/${ID}/passing.svg`],
    },
    { criterion: 2, met: true, evidence: 'npm run compile exit 0; tsc reports no errors in src/views/greeting.ts.', check: { command: 'npm run compile', exit: 0 } },
    {
      criterion: 3,
      met: true,
      evidence: 'Screenshot of the help text taken with the recorder.',
      review: `Judge whether the flag reads well: docs/demos/${ID}/quiet-flag.png`,
      media: ['../not-in-the-branch.png'],
    },
  ];
  const verify = {
    passed: true,
    checks: [
      { name: 'handoff', ok: true, detail: 'outcome done' },
      { name: 'acceptance', ok: true, detail: '3 criteria, all with evidence' },
      {
        name: 'rerun',
        ok: true,
        detail: '`npm run compile` exit 0; `npm test` exit 0 (3261 passing)',
        runs: [
          { command: 'npm run compile', exitCode: 0, durationMs: 9079 },
          { command: 'npm test', exitCode: 0, passing: 3261, failing: 0, durationMs: 52986 },
        ],
      },
    ],
  };
  return {
    id: ID,
    title: 'Add a --quiet flag',
    status: 'in_progress',
    priority: 2,
    issueType: 'task',
    dependencies: [],
    labels: ['dispatch-needs-merge', 'user-facing'],
    acceptanceCriteria: '1. `npm test` passes with the new --quiet tests\n2. `npm run compile` is clean\n3. [review] the help text for --quiet reads well',
    metadata: { git_worktree_path: worktree, ac_evidence: JSON.stringify(evidence), verify: JSON.stringify(verify), summary: 'Added --quiet', outcome: 'done' },
  };
}

const refuse = async () => {
  throw new Error('demo: no actions');
};
const noActions = { merge: refuse, reject: refuse, acceptAndDefer: refuse, showSession: refuse, setAside: refuse } as unknown as DecisionActions;

interface Readback {
  cards: number;
  bullets: number;
  checkLines: string[];
  images: { src: string; loaded: boolean }[];
  notShown: string[];
  runsRows: number;
}

const READBACK = `
  const cards = [...d.querySelectorAll('.ac-card')];
  return {
    cards: cards.length,
    bullets: d.querySelectorAll('.ac-card ul.points li').length,
    checkLines: [...d.querySelectorAll('.ac-card p.check')].map((p) => p.innerText),
    images: [...d.querySelectorAll('.ac-card img')].map((i) => ({ src: i.getAttribute('src').split('/').pop(), loaded: i.complete && i.naturalWidth > 0 })),
    notShown: [...d.querySelectorAll('.ac-card p.muted')].map((p) => p.innerText),
    runsRows: d.querySelectorAll('table.runs tr').length - 1,
  };`;

const steps: { title: string; shot: string; body: string }[] = [];

async function shot(title: string, name: string, body: string): Promise<void> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
  steps.push({ title, shot: name, body });
}

suite('bw-msxj.14: the decision screen shows each criterion as a readable card', function () {
  let readback: Readback | undefined;

  suiteSetup(async function () {
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    assert.ok(DEMO, 'BW_DEMO_PATH is not set');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(3000);
  });

  test('the cards: bullets, the check line with verify beside it, the picture and the diagram inline', async () => {
    const bead = fixtureBead(fixtureWorktree());
    DecisionPanel.show(ID, { backend: { show: async () => bead }, actions: noActions, report: () => undefined }, new vscode.EventEmitter<void>().event);
    await sleep(4000);
    readback = await inPanel<Readback>('ac-card', READBACK);
    assert.strictEqual(readback.cards, 3, 'one card per criterion');
    assert.strictEqual(readback.bullets, 3, 'the points are a bulleted list');
    assert.ok(readback.checkLines.some((l) => /npm test exit 0 · verify reran: exit 0, 3261 passing, 0 failing/.test(l)), readback.checkLines.join(' | '));
    assert.deepStrictEqual(readback.images.map((i) => i.src).sort(), ['passing.svg', 'quiet-flag.png'], 'both media inline');
    assert.ok(readback.images.every((i) => i.loaded), `every inline image decoded: ${JSON.stringify(readback.images)}`);
    assert.ok(readback.notShown.some((t) => t.includes('../not-in-the-branch.png')), 'the out-of-branch path is text');

    await inPanel('ac-card', `[...d.querySelectorAll('h2')].find((h) => h.textContent === 'Acceptance criteria').scrollIntoView(); return true;`);
    await sleep(800);
    await shot(
      'The [review] card first',
      '01-review-card',
      'Criteria come as cards, [review] ones first. The [review] card says "for your review", shows the pointer the session wrote, and renders the picture that pointer names right under it. The path that points outside the branch is shown as text and never loaded.',
    );
    await inPanel('ac-card', `[...d.querySelectorAll('.ac-card')][1].scrollIntoView(); return true;`);
    await sleep(800);
    await shot(
      'Bullets, the check line and a diagram',
      '02-met-cards',
      'Criterion 1 carries points, so its evidence is a bulleted list (paths still link to the file). Its backing command is a line of its own, `npm test` exit 0, with what verify got when it reran the same command beside it. The diagram the session listed in media sits under the criterion. Criterion 2 has no points: its evidence string shows as before.',
    );
    await inPanel('ac-card', `d.querySelector('table.runs').scrollIntoView(); return true;`);
    await sleep(800);
    await shot('Verify runs as a table', '03-verify-runs', "The Checks section now lists verify's runs as a table: command, exit, passing, failing, duration.");
  });

  suiteTeardown(() => {
    if (steps.length === 0) {
      return;
    }
    const md = [
      '# bw-msxj.14: readable per-criterion evidence at Merge',
      '',
      "The decision screen shows each acceptance criterion as its own card: criterion text, a status word, the session's `points` as bullets (or its `evidence` string when there are none), the `check` command and exit on a line of its own with verify's rerun of the same command beside it, and the entry's `media` (or the file a [review] pointer names) inline under the criterion.",
      '',
      'Captured by `npm run demo:evidence-cards`: the real `DecisionPanel` in a downloaded VS Code (default dark theme), on a fixture bead whose worktree is a folder inside the isolated demo workspace. Before each shot the webview DOM is read back:',
      '',
      '```',
      JSON.stringify(readback, null, 2),
      '```',
      '',
      ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', s.body, '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), md);
  });
});
