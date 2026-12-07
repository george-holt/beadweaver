/**
 * bw-fhcx: what the Ready to merge page offers about the commit message, seen in a real VS Code window: driven by
 * scripts/demo/run-commit-message-demo.js. The real DecisionPanel opens an invented bead ("Add a --units option to wx
 * forecast", docs/demos/bw-fhcx/sample.js) at Ready to merge with Stealth off, then on, then with the box unticked, and each
 * shot is the window's own pixels. Then it edits the summary, unticks the box and presses the real Merge button, and checks
 * the real panel handler saved both to the bead before merging. Everything runs against fixtures in memory: no bead store,
 * repo or `~/.claude` is touched. Writes docs/demos/bw-fhcx/vscode/ (screenshots, README.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
import { DecisionActions, DecisionPanel } from '../../views/decisionPanel';

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const sample = require(path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'bw-fhcx', 'sample.js')) as {
  ID: string;
  TITLE: string;
  criteria: string;
  evidence: unknown[];
  summary: string;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

const targets = async (): Promise<Target[]> => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];

/** One DevTools-protocol call against `target` (the workbench page by default); same mechanism as decisionPage.demo.ts. */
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

const steps: { title: string; shot: string; body: string }[] = [];
async function shot(title: string, name: string, body: string): Promise<void> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
  steps.push({ title, shot: name, body });
}

const bead = (extra: Record<string, string> = {}): Issue => ({
  id: sample.ID,
  title: sample.TITLE,
  status: 'in_progress',
  priority: 2,
  issueType: 'task',
  dependencies: [],
  labels: ['dispatch-needs-merge'],
  acceptanceCriteria: sample.criteria,
  metadata: { outcome: 'done', summary: sample.summary, handoff: 'Built and tested.', ac_evidence: JSON.stringify(sample.evidence), ...extra },
});

interface Readback {
  summary: string;
  ticked: boolean;
  notice: string;
}
const READBACK = `
  const box = d.getElementById('summary-edit');
  if (!box) return { summary: '', ticked: false, notice: '' };
  return { summary: box.value, ticked: d.getElementById('commit-include').checked, notice: d.querySelector('.summary-notice').textContent };`;

/** Scrolls the Summary editor to the top of the webview, so one window shot shows the box, the tick and the notice. */
const scrollToSummary = (): Promise<boolean> =>
  inPanel('summary-edit', `const h = d.getElementById('summary-edit').previousElementSibling; h.scrollIntoView({ block: 'start' }); return true;`);

let issue: Issue = bead();
const saved: { summary?: string; commitBody?: string }[] = [];
let merged = 0;
const actions = {
  merge: async () => {
    merged++;
    return { queued: true };
  },
} as unknown as DecisionActions;

function show(stealth: boolean): DecisionPanel {
  return DecisionPanel.show(
    sample.ID,
    {
      backend: { show: async () => issue },
      actions,
      report: () => undefined,
      stealth: () => stealth,
      saveSummary: async (_id, summary) => {
        saved.push({ summary });
        issue = { ...issue, metadata: { ...issue.metadata, summary } };
      },
      saveCommitBody: async (_id, value) => {
        saved.push({ commitBody: value });
        issue = { ...issue, metadata: { ...issue.metadata, commit_body: value } };
      },
    },
    new vscode.EventEmitter<void>().event,
  );
}

suite('bw-fhcx: Ready to merge says what goes into the commit message', function () {
  suiteSetup(async function () {
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(3000);
  });

  suiteTeardown(() => {
    if (steps.length === 0) {
      return;
    }
    const md = [
      '# bw-fhcx: the commit message, on the real Ready to merge page',
      '',
      'Captured by `npm run demo:commit-message`: the real `DecisionPanel` in a downloaded VS Code (Dark Modern), opened on an invented bead',
      '("Add a --units option to wx forecast", `docs/demos/bw-fhcx/sample.js`). The bead is passed to the panel in memory; nothing is written to any bead store, repo or `~/.claude`.',
      'Each shot is the window\'s own pixels, taken after the page\'s DOM was read back and asserted.',
      '',
      ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', s.body, '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'README.md'), md);
  });

  test('Stealth off: the summary is editable and the ids stay', async () => {
    show(false);
    await sleep(5000);
    const r = await inPanel<Readback>('summary-edit', READBACK);
    assert.ok(r.summary.includes('(bw-wxfc)'), `the box holds the summary as stored, id included (${r.summary})`);
    assert.ok(r.ticked, 'the box is ticked by default');
    assert.match(r.notice, /with the bead ids/);
    await scrollToSummary();
    await sleep(800);
    await shot('Stealth off', '01-stealth-off', 'The summary is editable text, the "Put the summary and criteria in the commit message" box is ticked, and the notice says the bead ids go in with it. The criteria below are read-only.');
  });

  test('Stealth on: the box shows the text with the id removed', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(1500);
    show(true);
    await sleep(5000);
    const r = await inPanel<Readback>('summary-edit', READBACK);
    assert.ok(!/bw-wxfc/.test(r.summary), `the box has no bead id (${r.summary})`);
    assert.ok(r.ticked);
    assert.match(r.notice, /every bead id and any mention of Beadweaver removed/);
    await scrollToSummary();
    await sleep(800);
    await shot('Stealth on', '02-stealth-on', 'The same page in a Stealth repo: the box already shows the summary as it will be written, with "(bw-wxfc)" gone, and the notice says every bead id and any mention of Beadweaver is removed. The criteria cards still show the bead\'s own evidence; the removal happens when the commit is written.');
  });

  test('Merge saves an edited summary and the unticked box to the bead first', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(1500);
    show(true);
    await sleep(5000);
    await inPanel(
      'summary-edit',
      `const b = d.getElementById('summary-edit'); b.value = 'Edited by the user at Ready to merge.'; d.getElementById('commit-include').checked = false; return true;`,
    );
    await scrollToSummary();
    await sleep(800);
    await shot('The user edits the summary and unticks the box', '03-edited-and-unticked', 'The summary was retyped in the box and the commit box unticked. Merge is about to be pressed.');
    await inPanel('summary-edit', `d.getElementById('btn-merge').click(); return true;`);
    await sleep(2500);
    assert.strictEqual(merged, 1, 'the panel called Merge once');
    assert.deepStrictEqual(saved, [{ summary: 'Edited by the user at Ready to merge.' }, { commitBody: 'none' }], 'the panel saved the edit and the choice, in that order, before merging');
    assert.strictEqual(issue.metadata?.commit_body, 'none');
    steps.push({ title: 'What the real Merge button saved', shot: '03-edited-and-unticked', body: 'Pressing Merge on the real panel saved `summary = "Edited by the user at Ready to merge."`, then `commit_body = none`, then queued the merge. With `commit_body = none` the merge queue writes the subject line alone.' });
  });
});
