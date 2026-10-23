/**
 * The themed form-control baseline (bw-gswv), seen in a real extension host under VS Code's default dark theme:
 * driven by scripts/demo/run-form-baseline-demo.js. The Issues list opens through its own command; the ask and
 * permission forms and the decision screen are the real render functions in a real webview (a pending ask needs a
 * live session, which this check of a stylesheet does not). Each shot is read back from the webview's own DOM: the
 * computed accent-color and color-scheme of its radios and checkboxes, and the background of its fields, must not be
 * the browser default. Writes docs/demos/bw-gswv/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
import { PendingAsk } from '../../dispatch/permissionBroker';
import { renderAskForm, renderPermissionForm } from '../../views/askFormHtml';
import { parseQuestions } from '../../views/askPrompt';
import { renderDecisionPanel } from '../../views/decisionHtml';

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

async function targets(): Promise<Target[]> {
  return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];
}

/** One DevTools-protocol call against `target` (the workbench page by default). */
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

interface Probe {
  bodyClass: string;
  toggles: { type: string; accent: string; scheme: string }[];
  fields: { tag: string; background: string; color: string }[];
}

/**
 * The computed style of every form control in the webview whose document holds `marker`. A webview is an
 * out-of-process iframe (a `vscode-webview` DevTools target) with its page in a nested `#active-frame`, the same
 * mechanism as decision.demo.ts's `inWebview`; this asks each such target until one has the marker.
 */
async function probe(marker: string): Promise<Probe> {
  const expression = `(() => {
    const f = document.querySelector('iframe#active-frame');
    const d = f ? f.contentDocument : document;
    if (!d || !d.body || !d.body.innerHTML.includes(${JSON.stringify(marker)})) return null;
    const cs = (e) => d.defaultView.getComputedStyle(e);
    return {
      bodyClass: d.body.className,
      toggles: [...d.querySelectorAll('input[type=radio], input[type=checkbox]')].map((e) => ({ type: e.type, accent: cs(e).accentColor, scheme: cs(e).colorScheme })),
      fields: [...d.querySelectorAll('input[type=text], input[type=search], textarea, select')].map((e) => ({ tag: e.tagName.toLowerCase() + (e.type ? '[' + e.type + ']' : ''), background: cs(e).backgroundColor, color: cs(e).color })),
    };
  })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url) && x.webSocketDebuggerUrl)) {
    try {
      const r = await cdp('Runtime.evaluate', { expression, returnByValue: true }, t);
      if (r.result?.value) {
        return r.result.value as Probe;
      }
    } catch {
      // a frame that went away or is not a webview: try the next
    }
  }
  throw new Error(`no webview frame holds "${marker}"`);
}

const WHITE = 'rgb(255, 255, 255)';

/** The check this bead is about: a dark-theme page whose radios, checkboxes and fields are not the browser default. */
function assertThemed(name: string, p: Probe, expect: { toggles: boolean; fields: boolean }): string {
  assert.ok(/vscode-dark/.test(p.bodyClass), `${name}: not a dark theme (${p.bodyClass})`);
  if (expect.toggles) {
    assert.ok(p.toggles.length > 0, `${name}: no radios or checkboxes`);
  }
  if (expect.fields) {
    assert.ok(p.fields.length > 0, `${name}: no fields`);
  }
  for (const t of p.toggles) {
    assert.strictEqual(t.scheme, 'dark', `${name}: ${t.type} color-scheme ${t.scheme}`);
    assert.notStrictEqual(t.accent, 'auto', `${name}: ${t.type} accent-color is the browser default`);
  }
  for (const f of p.fields) {
    assert.notStrictEqual(f.background, WHITE, `${name}: ${f.tag} background is white`);
  }
  return [
    `${p.toggles.length} radio/checkbox control(s): color-scheme ${[...new Set(p.toggles.map((t) => t.scheme))].join(', ') || '-'}, accent-color ${[...new Set(p.toggles.map((t) => t.accent))].join(', ') || '-'}`,
    `${p.fields.length} field(s): background ${[...new Set(p.fields.map((f) => f.background))].join(', ') || '-'}`,
  ].join('; ');
}

const steps: { title: string; shot: string; body: string; measured: string }[] = [];

async function shot(title: string, name: string, body: string, marker: string, expect: { toggles: boolean; fields: boolean }): Promise<void> {
  await sleep(2500);
  const measured = assertThemed(title, await probe(marker), expect);
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
  steps.push({ title, shot: name, body, measured });
}

function panel(title: string, html: string): vscode.WebviewPanel {
  const p = vscode.window.createWebviewPanel('beadweaver.demo.formBaseline', title, vscode.ViewColumn.One, { enableScripts: true });
  p.webview.html = html;
  return p;
}

const issue = (over: Partial<Issue> = {}): Issue => ({ id: 'bw-demo', title: 'Add a --quiet flag', status: 'in_progress', priority: 2, issueType: 'task', dependencies: [], ...over });

const ask: PendingAsk = {
  beadId: 'bw-demo',
  sessionId: 's',
  toolUseId: 'toolu_demo',
  toolName: 'AskUserQuestion',
  input: {
    questions: [
      { question: 'Which flag name reads best?', header: 'Flag', multiSelect: false, options: [{ label: '--quiet', description: 'The usual Unix spelling.' }, { label: '--silent' }] },
      { question: 'Which outputs should it suppress?', header: 'Scope', multiSelect: true, options: [{ label: 'The greeting' }, { label: 'Warnings' }, { label: 'Errors' }] },
    ],
  },
};

suite('bw-gswv: form controls follow the dark theme', function () {
  suiteSetup(async function () {
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(3000);
  });

  test('the Issues list: status filter checkboxes and the search box', async () => {
    await vscode.commands.executeCommand('beadweaver.openIssuesList');
    await shot(
      'The Issues list',
      '01-issues-list',
      '"Beadweaver: Open Issues List", unchanged except for the stylesheet: the status filter checkboxes are drawn dark with the theme accent, and the search box takes the input colours.',
      'data-status-filter',
      { toggles: true, fields: true },
    );
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('the ask form: radios, checkboxes and the Other fields', async () => {
    const p = panel('bw-demo asks', renderAskForm(ask, parseQuestions(ask.input)!, 'demo'));
    await shot(
      'The ask form',
      '02-ask-form',
      'A single-select question (radios) and a multi-select one (checkboxes), each with its Other field: no white circles, squares or boxes.',
      'Which flag name reads best?',
      { toggles: true, fields: true },
    );
    p.dispose();
  });

  test('the permission form: a checked radio and the session-prefix field', async () => {
    const p = panel(
      'bw-demo wants to run Bash',
      renderPermissionForm({ ...ask, toolName: 'Bash', input: { command: 'npm test' } }, { choices: ['Allow once', 'Allow for this session', 'Deny'], preselect: 'Allow once', prefixes: ['npm test'] }, 'demo'),
    );
    await shot(
      'The permission form',
      '03-permission-form',
      'The preselected choice shows the checked radio in the theme accent; the session-prefix field takes the input colours.',
      'Session prefixes',
      { toggles: true, fields: true },
    );
    p.dispose();
  });

  test('the decision screen: rating radios, the unsatisfied checkbox and the note fields (bw-nkns, now from the shared rule)', async () => {
    const p = panel('Merge bw-demo?', renderDecisionPanel({ kind: 'ready', issue: issue({ acceptanceCriteria: '1. [review] the flag reads well' }), demoMedia: [] }, undefined));
    await shot(
      'The decision screen',
      '04-decision-screen',
      "The decision screen's own copies of these rules are gone; it gets the same result from the shared baseline.",
      'dx-rating',
      { toggles: true, fields: true },
    );
    p.dispose();
  });

  suiteTeardown(() => {
    if (steps.length === 0) {
      return;
    }
    const md = [
      '# bw-gswv: form controls follow the VS Code theme',
      '',
      'Every webview that includes the shared stylesheet (`src/views/html.ts` `FORM_STYLE`, in `PANEL_STYLE` and `TOKEN_STYLE`) now draws radios and checkboxes with `accent-color: var(--vscode-focusBorder)` and the theme\'s `color-scheme`, and text inputs, textareas and selects with the `--vscode-input-*` colours. Before, they were the browser defaults: white against a dark theme.',
      '',
      "Captured by `npm run demo:form-baseline` in a downloaded VS Code with its default dark theme. Each \"Measured\" line is read from the webview's own DOM (`getComputedStyle`) at the moment of the screenshot, and the run fails if a control is still the browser default.",
      '',
      ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', s.body, '', `Measured: ${s.measured}.`, '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), md);
  });
});
