/**
 * The shared webview buttons follow the theme (bw-jvfv), seen in a real extension host: driven by
 * scripts/demo/run-button-theme-demo.js. The decision screen (a simple, non-Preact webview that embeds TOKEN_STYLE) is
 * opened under Dark Modern, Light Modern and High Contrast Dark; for each, a shot with no button focused and a shot
 * with a button keyboard-focused. Each shot is read back from the webview's DOM: the computed border colour of
 * #btn-merge must be the theme's --vscode-button-border (or transparent where the theme sets none), and the focused
 * button must match :focus-visible with a drawn outline. Writes docs/demos/bw-jvfv/ (screenshots, walkthrough.md).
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
  themeBorder: string;
  border: string;
  focusVisible: boolean;
  outline: string;
}

/** Evaluate `act` (which may focus a button) then read #btn-merge's computed style in the webview holding `marker`. */
async function probe(marker: string, focus: boolean): Promise<Probe> {
  const expression = `(() => {
    const f = document.querySelector('iframe#active-frame');
    const d = f ? f.contentDocument : document;
    if (!d || !d.body || !d.body.innerHTML.includes(${JSON.stringify(marker)})) return null;
    const cs = (e) => d.defaultView.getComputedStyle(e);
    const b = d.getElementById('btn-merge');
    if (${focus}) { b.focus(); } else if (d.activeElement && d.activeElement.blur) { d.activeElement.blur(); }
    const probe = d.createElement('span');
    probe.style.color = 'var(--vscode-button-border, transparent)';
    d.body.appendChild(probe);
    const themeBorder = cs(probe).color;
    probe.remove();
    return {
      bodyClass: d.body.className,
      themeBorder,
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

const issue = (over: Partial<Issue> = {}): Issue => ({ id: 'bw-demo', title: 'Add a --quiet flag', status: 'in_progress', priority: 2, issueType: 'task', dependencies: [], ...over });

const THEMES: { name: string; slug: string; cls: RegExp }[] = [
  { name: 'Dark Modern', slug: 'dark-modern', cls: /vscode-dark/ },
  { name: 'Light Modern', slug: 'light-modern', cls: /vscode-light/ },
  { name: 'Default High Contrast', slug: 'high-contrast-dark', cls: /vscode-high-contrast(?!-light)/ },
];

const steps: { title: string; shot: string; measured: string }[] = [];

suite('bw-jvfv: shared webview buttons follow the theme', function () {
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
      const p = vscode.window.createWebviewPanel('beadweaver.demo.buttonTheme', 'Merge bw-demo?', vscode.ViewColumn.One, { enableScripts: true });
      p.webview.html = renderDecisionPanel({ kind: 'ready', issue: issue({ acceptanceCriteria: '1. [review] the flag reads well' }), demoMedia: [] }, undefined);
      await sleep(2500);

      for (const focus of [false, true]) {
        const pr = await probe('btn-merge', focus);
        assert.ok(theme.cls.test(pr.bodyClass), `${theme.name}: body is "${pr.bodyClass}"`);
        const drawn = pr.border.replace(/ [\d.]+px solid$/, '');
        // The webview's own zoom scales a CSS 1px (0.67px here), so the width is checked as drawn, not as 1px.
        assert.ok(/ (?!0px)[\d.]+px solid$/.test(pr.border), `${theme.name}: button border is ${pr.border}`);
        assert.strictEqual(drawn, pr.themeBorder, `${theme.name}: button border colour is not --vscode-button-border`);
        if (focus) {
          assert.ok(pr.focusVisible, `${theme.name}: focused button does not match :focus-visible`);
          assert.ok(/^solid (?!0px)[\d.]+px /.test(pr.outline), `${theme.name}: focus outline is ${pr.outline}`);
        } else {
          assert.ok(!pr.focusVisible, `${theme.name}: unfocused button matches :focus-visible`);
        }
        await sleep(400);
        const name = `${theme.slug}-${focus ? 'focused' : 'unfocused'}`;
        const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
        steps.push({
          title: `${theme.name}, ${focus ? 'keyboard-focused' : 'unfocused'}`,
          shot: name,
          measured: `Merge button border ${pr.border} (theme --vscode-button-border resolves to ${pr.themeBorder}); :focus-visible ${pr.focusVisible}; outline ${pr.outline}`,
        });
      }
      p.dispose();
    });
  }

  suiteTeardown(() => {
    if (steps.length === 0) {
      return;
    }
    const md = [
      '# bw-jvfv: shared webview buttons follow the theme',
      '',
      "The decision screen's buttons (a simple webview using `TOKEN_STYLE`, `src/views/html.ts`) now draw `1px solid var(--vscode-button-border, transparent)` and show a `1px` `--vscode-focusBorder` outline on keyboard focus. Before: `border: 0` and no focus rule.",
      '',
      "Captured by `npm run demo:button-theme` in a downloaded VS Code. Each \"Measured\" line is read from the webview's own DOM at the moment of the screenshot, and the run fails if the border is not the theme's, or a focused button shows no outline.",
      '',
      '**For the human at Merge:** judge that the border (where the theme defines one, e.g. Dark Modern and High Contrast) and the focus ring are visible in each theme.',
      '',
      ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', `Measured: ${s.measured}.`, '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), md);
  });
});
