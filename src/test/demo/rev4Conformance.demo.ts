/**
 * The rev-4 conformance demo (bw-ypkh.6), the closing demo of epic bw-ypkh, driven inside the extension host by
 * scripts/demo/run-rev4-conformance-demo.js -- once against the extension built from main just before the epic
 * (BW_REV4_PHASE=before) and once against this branch (after), on identically seeded workspaces. It opens, in turn,
 * the decision screen (Merge… on a Ready-to-merge bead), the bead panel, the Dispatch page's Focus, Matrix and
 * Dependencies views, and the Ask form (a scripted session's AskUserQuestion, scripts/demo/fake-rev4-ask-session.js),
 * and screenshots each in Light Modern and Dark Modern under the names scripts/demo/rev4-conformance.js gives them.
 * Everything is reached through the extension's registered commands and the pages' own controls, never by calling
 * a panel class directly, so the same driver runs unchanged against either build.
 */

import * as assert from 'assert';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const PHASE = process.env.BW_REV4_PHASE ?? '';
const SESSION_LOG = process.env.BW_REV4_SESSION_LOG ?? '';
/** The fixture beads scripts/demo/run-rev4-conformance-demo.js adds to the complex scenario. */
const READY = 'demo-rev4-merge';
const ASK = 'demo-rev4-ask';
/** A complex-scenario bead with blockers on both sides (waits on demo-i18n2 and demo-eng4, unblocks demo-i18n5 and demo-doc2). */
const FOCUS_BEAD = 'demo-i18n3';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { shotName, THEMES } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'rev4-conformance.js')) as {
  shotName(surface: string, theme: string, phase: string): string;
  THEMES: { name: string; key: string }[];
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { TOOL_USE_ID } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'fake-rev4-ask-session.js')) as { TOOL_USE_ID: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 120_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch {
      // the page or webview not there yet: try again
    }
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

type Target = { type: string; url: string; webSocketDebuggerUrl: string };
const targets = async (): Promise<Target[]> => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];

/** One DevTools-protocol call against `target`; undefined if the socket fails or the call errors. */
async function call(target: Target, method: string, params: Record<string, unknown>): Promise<any> {
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(target.webSocketDebuggerUrl);
  const result = await new Promise<any>((resolve) => {
    ws.onerror = () => resolve(undefined);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (e: { data: string }) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) {
        resolve(m.error ? undefined : m.result);
      }
    };
  });
  try {
    ws.close();
  } catch {
    // already closed
  }
  return result;
}

async function workbench(): Promise<Target> {
  const page = (await targets()).find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  return page;
}

async function png(): Promise<Buffer> {
  const r = await call(await workbench(), 'Page.captureScreenshot', { format: 'png' });
  assert.ok(r?.data, 'Page.captureScreenshot returned nothing');
  return Buffer.from(r.data, 'base64');
}

async function inPage<T>(expression: string): Promise<T> {
  const r = await call(await workbench(), 'Runtime.evaluate', { expression, returnByValue: true });
  return r?.result?.value as T;
}

/**
 * `expression` (over `document`) in whichever webview has an element matching `marker` (over `document_`): a webview
 * is an out-of-process iframe, its page in a nested `#active-frame` -- decision.demo.ts's `inWebview`, unchanged.
 */
async function inWebview<T>(marker: string, expression: string): Promise<T> {
  const wrapped = `(() => { const f = document.querySelector('iframe#active-frame'); const document_ = f ? f.contentDocument : document; if (!document_ || !(${marker})) return { none: true }; return { value: (function (document) { return ${expression}; })(document_) }; })()`;
  const list = await targets();
  for (const t of list.filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url))) {
    const v = (await call(t, 'Runtime.evaluate', { expression: wrapped, returnByValue: true }))?.result?.value;
    if (v && !v.none) {
      return v.value as T;
    }
  }
  throw new Error(`no webview matches ${marker}`);
}

const DECISION = `document_.getElementById('btn-merge')`;
const ASK_FORM = `document_.getElementById('form')`;
const DISPATCH = `document_.querySelector('.tabs')`;

function tabLabels(): string[] {
  return vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.label);
}

/** The open surface, once per theme, as `shotName(surface, theme, PHASE)`. */
async function shoot(surface: string): Promise<void> {
  for (const theme of THEMES) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme.name, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('notifications.clearAll');
    await sleep(1500); // the theme reaches every webview's --vscode-* variables
    fs.writeFileSync(path.join(OUT, 'screenshots', shotName(surface, theme.key, PHASE)), await png());
  }
}

/** Clicks the button among `selector` whose trimmed text is `label`, in the Dispatch page. */
async function clickDispatch(selector: string, label: string): Promise<void> {
  const clicked = await inWebview<boolean>(
    DISPATCH,
    `(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (b) b.click(); return !!b; })()`,
  );
  assert.ok(clicked, `no "${label}" among ${selector} on the Dispatch page`);
  await sleep(2500);
}

/**
 * VS Code refuses modal dialogs while an extension-test run hosts it, so the one-time "Before Beadweaver starts its
 * first AI session" disclosure is answered Continue here, as decision.demo.ts answers it.
 */
function acknowledgeFirstSessionPolicy(): void {
  const win = vscode.window as unknown as { showWarningMessage: (...a: any[]) => Thenable<string | undefined> };
  const original = win.showWarningMessage.bind(vscode.window);
  win.showWarningMessage = (message: string, ...rest: any[]) =>
    /^Before Beadweaver starts its first AI session$/.test(message) ? Promise.resolve('Continue') : original(message, ...rest);
}

suite(`Rev-4 conformance: ${PHASE}`, function () {
  this.bail(true);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT && (PHASE === 'before' || PHASE === 'after'), 'run through scripts/demo/run-rev4-conformance-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    acknowledgeFirstSessionPolicy();
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    // The whole window width for the surface: no Explorer, no Chat panel.
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await sleep(3000); // the first bd read
  });

  setup(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(500);
  });

  test('decision screen', async () => {
    await vscode.commands.executeCommand('beadweaver.mergeReviewBead', READY);
    await until('the decision screen', () => inWebview<boolean>(DECISION, 'true'));
    await sleep(1500);
    const observed = await inWebview<{ mergeClass: string; otherButtonClasses: string[]; rawLabelShown: boolean }>(
      DECISION,
      `({ mergeClass: document.getElementById('btn-merge').className, otherButtonClasses: [...document.querySelectorAll('button')].filter((b) => b.id !== 'btn-merge' && /reject|defer/i.test(b.id + ' ' + b.textContent)).map((b) => b.className), rawLabelShown: /(^|[^a-z])dispatch-[a-z]/.test(document.body.textContent) })`, // textContent runs chips together ("P1dispatch-…"): no \\b
    );
    fs.writeFileSync(path.join(OUT, `observations-${PHASE}.json`), JSON.stringify(observed, null, 2));
    // The Decide section, with Merge and its sibling actions, sits below the fold: the shot is of the decision itself.
    await inWebview<boolean>(DECISION, `(document.getElementById('btn-merge').scrollIntoView({ block: 'end' }), true)`);
    await shoot('decision');
  });

  test('bead panel', async () => {
    await vscode.commands.executeCommand('beadweaver.openBead', READY);
    await until(`a tab for ${READY}`, () => tabLabels().some((l) => l.includes(READY)));
    await sleep(2500);
    await shoot('bead-panel');
  });

  test('Dispatch: Focus, Matrix and Dependencies', async () => {
    await vscode.commands.executeCommand('beadweaver.openDispatch');
    await until('the Dispatch page', () => inWebview<boolean>(DISPATCH, 'true'));
    await sleep(2500);
    await clickDispatch('.tabs button', 'Dispatch');
    // Focus draws nothing until a bead is the shared selection: pick it from Beads first, as capture-dep-views.ts does.
    await clickDispatch('.views button', 'Beads');
    const picked = await inWebview<boolean>(
      DISPATCH,
      `(() => { const r = [...document.querySelectorAll('button.row')].find((b) => (b.querySelector('.meta')?.textContent ?? '').trim().startsWith(${JSON.stringify(FOCUS_BEAD + ' ')})); if (r) r.click(); return !!r; })()`,
    );
    assert.ok(picked, `no ${FOCUS_BEAD} row in Beads`);
    await sleep(1500);
    for (const [label, surface] of [['Focus', 'focus'], ['Matrix', 'matrix'], ['Dependencies', 'dependencies']]) {
      await clickDispatch('.views button', label);
      await shoot(surface);
    }
  });

  test('Ask form', async () => {
    await vscode.commands.executeCommand('beadweaver.launchBead', ASK);
    const asking = `Dispatched session (${ASK})`;
    const notifications = () => inPage<string[]>(`[...document.querySelectorAll('.notification-list-item-message')].map((m) => m.textContent)`);
    try {
      await until(`the "${asking}" notification`, async () => (await notifications()).some((t) => t.includes(asking)));
    } catch (err) {
      // What a failed launch leaves behind: the notifications on screen, the bead's own state, the session's output.
      const shown = await notifications().catch(() => []);
      let log = '(no session log)';
      try {
        log = fs.readFileSync(SESSION_LOG, 'utf8');
      } catch {
        // the session never started
      }
      const bead = await new Promise<string>((resolve) =>
        execFile('bd', ['show', ASK, '--json'], { cwd: DEMO, shell: true, encoding: 'utf8' }, (e, stdout, stderr) => resolve(e ? `bd show failed: ${stderr}` : stdout)),
      );
      throw new Error(`${(err as Error).message}\nnotifications: ${JSON.stringify(shown)}\nsession log: ${log}\n${ASK}: ${bead}`);
    }
    // Not awaited: the command resolves only once the form is answered, which is the denial below.
    void vscode.commands.executeCommand('beadweaver.answerAsk', ASK, TOOL_USE_ID);
    await until('the Ask form', () => inWebview<boolean>(ASK_FORM, 'true'));
    await sleep(1500);
    await shoot('ask-form');
    await vscode.commands.executeCommand('beadweaver.denyAsk', ASK, TOOL_USE_ID); // the scripted session exits on it
    await sleep(1000);
  });
});
