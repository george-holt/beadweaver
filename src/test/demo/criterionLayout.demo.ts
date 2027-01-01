/**
 * The decision screen's criterion layout (bw-cwtp.6), seen in a real extension host: driven by
 * scripts/demo/run-criterion-layout-demo.js. The real DecisionPanel opens a fixture bead with a plain claim criterion
 * ("... Checked by: ..."), a [review] criterion ("? Yes if ... No if ...") and an older criterion with no Checked by.
 * The webview DOM is read back before the shot. Writes docs/demos/bw-cwtp.6/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
import { DecisionActions, DecisionPanel } from '../../views/decisionPanel';

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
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
      // a frame that went away: try the next
    }
  }
  throw new Error(`no webview frame holds "${marker}"`);
}

const CRITERIA = [
  "1. A user sees each criterion's claim first, with how it is checked smaller beneath. Checked by: a decisionHtml unit test.",
  '2. [review] Does the Merge screen read well? Yes if the claim leads and the check sits smaller beneath it. No if the check competes with the claim.',
  '3. An older criterion with no check named looks as it always did.',
].join('\n');

function fixtureBead(): Issue {
  const evidence = [
    { criterion: 1, met: true, evidence: 'decisionHtml unit test passes', points: ['npm test, exit 0'] },
    { criterion: 2, met: true, evidence: 'Screenshot on the branch.', review: 'Judge the layout: docs/demos/bw-cwtp.6/screenshots/01-criterion-layout.png' },
    { criterion: 3, met: true, evidence: 'existing decision screen tests pass unchanged' },
  ];
  return {
    id: ID,
    title: 'Merge screen leads with what each criterion promises',
    status: 'in_progress',
    priority: 2,
    issueType: 'task',
    dependencies: [],
    labels: ['dispatch-needs-merge', 'user-facing'],
    acceptanceCriteria: CRITERIA,
    metadata: { ac_evidence: JSON.stringify(evidence), summary: 'Criterion layout', outcome: 'done' },
  };
}

const refuse = async () => {
  throw new Error('demo: no actions');
};
const noActions = { merge: refuse, reject: refuse, acceptAndDefer: refuse, showSession: refuse, setAside: refuse } as unknown as DecisionActions;

interface Readback {
  claims: string[];
  checked: string[];
  yesIf: string[];
  noIf: string[];
  verdictButtons: string[];
}

const READBACK = `
  return {
    claims: [...d.querySelectorAll('.ac-text')].map((e) => e.innerText),
    checked: [...d.querySelectorAll('.ac-checked')].map((e) => e.textContent), // a met criterion's card is folded
    yesIf: [...d.querySelectorAll('.yes-if')].map((e) => e.innerText),
    noIf: [...d.querySelectorAll('.no-if')].map((e) => e.innerText),
    verdictButtons: [...d.querySelectorAll('.vd button')].map((b) => b.innerText),
  };`;

suite('bw-cwtp.6: the Merge screen leads with the claim and shows a review question beside its checkbox', function () {
  let readback: Readback | undefined;

  suiteSetup(async function () {
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(3000);
  });

  test('claim, Checked by beneath, Yes if / No if, and Looks right / Not right below', async () => {
    const bead = fixtureBead();
    DecisionPanel.show(ID, { backend: { show: async () => bead }, actions: noActions, report: () => undefined }, new vscode.EventEmitter<void>().event);
    await sleep(4000);
    readback = await inPanel<Readback>('ac-card', READBACK);
    assert.ok(readback.claims.includes("A user sees each criterion's claim first, with how it is checked smaller beneath."), readback.claims.join(' | '));
    assert.deepStrictEqual(readback.checked, ['Checked by: a decisionHtml unit test.']);
    assert.strictEqual(readback.yesIf.length, 1);
    assert.strictEqual(readback.noIf.length, 1);
    assert.deepStrictEqual(readback.verdictButtons, ['Looks right', 'Not right'], 'the [review] criterion has both buttons');
    assert.ok(readback.claims.includes('An older criterion with no check named looks as it always did.'));
    await inPanel('ac-card', `[...d.querySelectorAll('h2')].find((h) => h.textContent === 'Acceptance criteria').scrollIntoView(); return true;`);
    await sleep(800);
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, 'screenshots', '01-criterion-layout.png'), Buffer.from(data, 'base64'));
  });

  suiteTeardown(() => {
    if (!readback) {
      return;
    }
    fs.writeFileSync(
      path.join(OUT, 'walkthrough.md'),
      [
        '# bw-cwtp.6: the Merge screen leads with the claim',
        '',
        'Captured by `npm run demo:criterion-layout`: the real `DecisionPanel` in VS Code on a fixture bead. Criterion 1 is a plain claim with a smaller "Checked by" beneath; criterion 2 is a [review] question with Yes if and No if, and Looks right and Not right below; criterion 3 has no Checked by and renders as before. Webview DOM read back:',
        '',
        '```',
        JSON.stringify(readback, null, 2),
        '```',
        '',
        '![criterion layout](screenshots/01-criterion-layout.png)',
        '',
      ].join('\n'),
    );
  });
});
