/**
 * Decision options look like buttons (bw-xmcn), seen in a real extension host: driven by
 * scripts/demo/run-decision-options-demo.js. The "Your call" card (a failed bead with a decision) is opened under Dark
 * Modern, Light Modern and High Contrast Dark; each shot is read back from the webview's DOM: the first option button
 * must draw a visible (non-transparent, non-zero) border, and the keyboard-focused one a drawn outline.
 * Writes docs/demos/bw-xmcn/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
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
  border: string;
  focusVisible: boolean;
  outline: string;
}

/** Focus (or blur) the first option in the webview holding `marker`, then read its computed style. */
async function probe(marker: string, focus: boolean): Promise<Probe> {
  const expression = `(() => {
    const f = document.querySelector('iframe#active-frame');
    const d = f ? f.contentDocument : document;
    if (!d || !d.body || !d.body.innerHTML.includes(${JSON.stringify(marker)})) return null;
    const cs = (e) => d.defaultView.getComputedStyle(e);
    const b = d.querySelector('[data-option="0"]');
    if (${focus}) { b.focus(); } else if (d.activeElement && d.activeElement.blur) { d.activeElement.blur(); }
    return {
      bodyClass: d.body.className,
      border: cs(b).borderTopColor + ' ' + cs(b).borderTopWidth + ' ' + cs(b).borderTopStyle,
      focusVisible: b.matches(':focus-visible'),
      outline: cs(b).outlineStyle + ' ' + cs(b).outlineWidth + ' ' + cs(b).outlineColor,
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

const issue = (over: Partial<Issue> = {}): Issue => ({ id: 'bw-uvdx', title: 'Add a --quiet flag', status: 'in_progress', priority: 2, issueType: 'task', dependencies: [], ...over });

const decision = {
  ask: 'The verify step failed on a test that also fails on main. What should happen next?',
  options: [
    { label: 'Fix it in this session', consequence: 'The agent keeps the session and repairs the failure.' },
    { label: 'Explain the failure first', consequence: 'The agent explains before changing anything.' },
    { label: 'Discuss', consequence: 'Talk it through in the session.' },
  ],
  recommendation: { option: 'Fix it in this session', why: 'The failure is local to this bead.' },
  detail: '',
};

const THEMES: { name: string; slug: string; cls: RegExp }[] = [
  { name: 'Dark Modern', slug: 'dark-modern', cls: /vscode-dark/ },
  { name: 'Light Modern', slug: 'light-modern', cls: /vscode-light/ },
  { name: 'Default High Contrast', slug: 'high-contrast-dark', cls: /vscode-high-contrast(?!-light)/ },
];

const steps: { title: string; shot: string; measured: string }[] = [];

suite('bw-xmcn: decision options look like buttons', function () {
  suiteSetup(async function () {
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(2000);
  });

  for (const theme of THEMES) {
    test(`${theme.name}: unfocused and keyboard-focused`, async function () {
      this.timeout(60000);
      await vscode.workspace.getConfiguration('workbench').update('colorTheme', theme.name, vscode.ConfigurationTarget.Global);
      await sleep(2500);
      const p = vscode.window.createWebviewPanel('beadweaver.demo.decisionOptions', 'Your call: bw-uvdx', vscode.ViewColumn.One, { enableScripts: true });
      p.webview.html = renderDecisionPanel({ kind: 'failed', issue: issue({ labels: ['dispatch-waiting'] }), demoMedia: [], decision }, undefined);
      await sleep(2500);

      for (const focus of [false, true]) {
        const pr = await probe('data-option', focus);
        assert.ok(theme.cls.test(pr.bodyClass), `${theme.name}: body is "${pr.bodyClass}"`);
        assert.ok(/ (?!0px)[\d.]+px solid$/.test(pr.border), `${theme.name}: option border is ${pr.border}`);
        assert.ok(!/^rgba\(\d+, \d+, \d+, 0\)|^transparent/.test(pr.border), `${theme.name}: option border is transparent: ${pr.border}`);
        if (focus) {
          assert.ok(pr.focusVisible, `${theme.name}: focused option does not match :focus-visible`);
          assert.ok(/^solid (?!0px)[\d.]+px /.test(pr.outline), `${theme.name}: focus outline is ${pr.outline}`);
        }
        await sleep(400);
        const name = `${theme.slug}-${focus ? 'focused' : 'unfocused'}`;
        const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
        steps.push({ title: `${theme.name}, ${focus ? 'keyboard-focused' : 'unfocused'}`, shot: name, measured: `first option border ${pr.border}; :focus-visible ${pr.focusVisible}; outline ${pr.outline}` });
      }
      p.dispose();
    });
  }

  suiteTeardown(() => {
    if (steps.length === 0) {
      return;
    }
    const md = [
      '# bw-xmcn: decision options look like buttons',
      '',
      'The "Your call" options draw `1px solid var(--vscode-button-border, var(--vscode-panel-border, ...))`, darken on hover, show a `--vscode-focusBorder` ring on keyboard focus and end in a chevron. Before: no edge, so in a theme whose secondary button is close to the editor background they read as a paragraph.',
      '',
      "Captured by `npm run demo:decision-options` in a downloaded VS Code. Each \"Measured\" line is read from the webview's DOM at the moment of the screenshot; the run fails if the border is transparent or a focused option shows no outline.",
      '',
      '**For the human at Merge:** judge that each option is recognisably a button without hovering, in each theme.',
      '',
      ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', `Measured: ${s.measured}.`, '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), md);
  });
});
