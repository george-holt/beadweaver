/**
 * Bead-form control sizing (bw-yzwf.13), seen in a real extension host: driven by
 * scripts/demo/run-bead-form-sizing-demo.js against a throwaway, seeded bw-demo. A seeded bead (demo-shout) is
 * given a description, acceptance criteria, design and notes of the length real beads carry, then opened with
 * Edit Bead… in the bead panel. Shots: the form under the previous stylesheet (its rules restored in the same page,
 * and the auto-grown heights cleared, for the "before"), then as shipped at a normal and a narrow panel width.
 * Every shot's control heights are read back from the webview's own DOM (`getBoundingClientRect`) and written
 * beside it. Writes docs/demos/bw-yzwf.13/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const BEAD = 'demo-shout';

const DESCRIPTION = [
  'greet.py prints "Hello, <name>!". Add a --shout flag that upper-cases the whole greeting, for the terminal',
  'demo where the greeting has to be readable from the back of the room.',
  '',
  'Scope: greet.py and test_greet.py only. The flag is a plain boolean; no SHOUT environment variable, and no',
  'change to the default output. Upper-casing applies to the name as typed, so non-ASCII names are upper-cased',
  'by str.upper(), which is good enough for the demo and is called out in the notes rather than solved here.',
  '',
  'Out of scope: --whisper, colour, and any change to the farewell function (demo-bye), which must stay',
  'conflict-free with this bead.',
].join('\n');
const ACCEPTANCE = [
  '1. `python greet.py --shout Ada` prints `HELLO, ADA!`',
  '2. `python greet.py Ada` still prints `Hello, Ada!`',
  '3. `python greet.py --shout` with no name prints `HELLO, WORLD!`',
  '4. --help lists --shout with a one-line description',
  '5. test_greet.py covers all four and passes',
].join('\n');
const DESIGN = 'argparse store_true flag; upper-case the formatted string once, at print time, so the greeting template stays the single source of the wording.';
const NOTES = 'str.upper() on "Ödön" gives "ÖDÖN"; fine for the demo.';

/**
 * The bead form's rules before bw-yzwf.13 (src/views/beadForm.ts on main at fea35580), restated with !important
 * so they win over the shipped rules in the same page. Used only for the "before" shot.
 */
const BEFORE_STYLE = `
  .bead-form label { font-size: var(--fs-meta) !important; font-weight: normal !important; margin: 10px 0 2px !important; }
  .bead-form input[type="text"], .bead-form select, .bead-form textarea { padding: 4px 6px !important; font-size: inherit !important; }
  .bead-form input[type="text"], .bead-form select { min-height: 0 !important; }
  .bead-form textarea { min-height: 4em !important; line-height: normal !important; }
  .bead-form table.dep-rows { border-collapse: separate !important; }
  .bead-form table.dep-rows td { padding: 2px 4px 2px 0 !important; width: auto !important; }
  .bead-form table.dep-rows select { min-width: 0 !important; }
`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node (beadCrud.demo.ts's helper). */
function bd(...args: string[]): string {
  let cmd = 'bd';
  let pre: string[] = [];
  if (process.platform === 'win32') {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
      if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) {
        cmd = 'node';
        pre = [js];
        break;
      }
    }
  }
  const r = spawnSync(cmd, [...pre, ...args], { cwd: DEMO, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`bd ${args.join(' ')} failed: ${r.stderr || r.error}`);
  }
  return r.stdout;
}

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch {
      // the webview still loading: try again
    }
    await sleep(300);
  }
  throw new Error(`timed out waiting for ${what}`);
}

type Target = { type: string; url: string; webSocketDebuggerUrl: string };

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

/** Runs `expression` (over `document`) in the bead panel's form for BEAD: the webview target whose nested `#active-frame` holds it. */
async function inForm<T>(expression: string): Promise<T> {
  const wrapped = `(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; if (!d || !d.querySelector('#bead-form[data-bead-id="${BEAD}"]')) return { none: true }; return { value: (function (document, window) { return ${expression}; })(d, d.defaultView) }; })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url) && x.webSocketDebuggerUrl)) {
    try {
      const r = await cdp('Runtime.evaluate', { expression: wrapped, returnByValue: true }, t);
      const v = r.result?.value;
      if (v && !v.none) {
        return v.value as T;
      }
    } catch {
      // a frame that went away: try the next
    }
  }
  throw new Error(`no webview holds the bead form for ${BEAD}`);
}

interface Measure {
  width: number;
  textareas: Record<string, number>;
  inputs: Record<string, number>;
  labelFontPx: number;
  depSelectWidth: number | null;
}

const measure = () =>
  inForm<Measure>(`(() => {
    const h = (id) => Math.round(document.getElementById(id).getBoundingClientRect().height);
    const ta = {}; for (const id of ['bf-description', 'bf-acceptanceCriteria', 'bf-design', 'bf-notes']) ta[id.slice(3)] = h(id);
    const inp = {}; for (const id of ['bf-title', 'bf-type', 'bf-assignee', 'bf-labels']) inp[id.slice(3)] = h(id);
    const dep = document.querySelector('[data-dep-type]');
    return {
      width: Math.round(document.getElementById('bead-form').getBoundingClientRect().width),
      textareas: ta, inputs: inp,
      labelFontPx: parseFloat(window.getComputedStyle(document.querySelector('.bead-form label')).fontSize),
      depSelectWidth: dep ? Math.round(dep.getBoundingClientRect().width) : null,
    };
  })()`);

const describe = (m: Measure) =>
  `form ${m.width}px wide; textareas (px) ${Object.entries(m.textareas).map(([k, v]) => `${k} ${v}`).join(', ')}; ` +
  `inputs/selects (px) ${Object.entries(m.inputs).map(([k, v]) => `${k} ${v}`).join(', ')}; label font ${m.labelFontPx}px; ` +
  `dependency type select ${m.depSelectWidth ?? '-'}px wide`;

const steps: { title: string; shot: string; body: string; measured: string }[] = [];
let normalWidth = 0;

async function shot(title: string, name: string, body: string): Promise<Measure> {
  await sleep(1500);
  const m = await measure();
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
  steps.push({ title, shot: name, body, measured: describe(m) });
  return m;
}

/** Scrolls the panel so the form's first textarea is at the top; the shots are about the edit controls. */
const scrollToFields = () => inForm<boolean>(`(document.getElementById('bf-title').scrollIntoView({ block: 'start' }), true)`);

function assertSized(m: Measure, where: string): void {
  const t = m.textareas;
  assert.strictEqual(new Set(Object.values(t)).size, 4, `${where}: the four long-text fields are not all one height (${JSON.stringify(t)})`);
  assert.ok(t.description > t.notes, `${where}: description is taller than notes`);
  for (const [k, v] of Object.entries(m.inputs)) {
    assert.ok(v >= 28, `${where}: ${k} is at least 28px tall (${v})`);
  }
  assert.ok(m.labelFontPx >= 13, `${where}: labels at body size (${m.labelFontPx}px)`);
  if (m.depSelectWidth !== null) {
    assert.ok(m.depSelectWidth >= 150, `${where}: dependency type select at least 150px (${m.depSelectWidth})`);
  }
}

suite('bw-yzwf.13: the bead form sizes each control to its content', function () {
  suiteSetup(async function () {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-bead-form-sizing-demo.js');
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    bd('update', BEAD, '--description', DESCRIPTION, '--acceptance', ACCEPTANCE, '--design', DESIGN, '--notes', NOTES);
    bd('dep', 'add', BEAD, 'demo-bye', '--type', 'related');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await sleep(1500);
    await vscode.commands.executeCommand('beadweaver.editBead', BEAD);
    await until('the bead form', () => inForm<boolean>('true'));
    await sleep(1500);
    assert.strictEqual(await inForm<string>(`document.getElementById('bf-design').value`), DESIGN, 'the Design field shows the stored design');
  });

  test('before: one shared 4em height, small labels, cramped inputs', async () => {
    await inForm<boolean>(`(() => {
      const s = document.createElement('style'); s.id = 'bw-before'; s.textContent = ${JSON.stringify(BEFORE_STYLE)}; document.head.appendChild(s);
      for (const id of ['bf-description', 'bf-acceptanceCriteria', 'bf-design', 'bf-notes']) document.getElementById(id).style.height = '';
      return true; })()`);
    await scrollToFields();
    const m = await shot(
      'Before (normal width)',
      '01-before',
      "The previous stylesheet's rules, restored in the same page for this shot: every long-text field starts at the same 4em and scrolls after about three lines; labels are at the 12px meta size; inputs and selects are as short as their padding.",
    );
    assert.strictEqual(new Set(Object.values(m.textareas)).size, 1, `before: all four long-text fields share one height (${JSON.stringify(m.textareas)})`);
    await inForm<boolean>(`(document.getElementById('bw-before').remove(), window.dispatchEvent(new Event('resize')), true)`);
  });

  test('after, at a normal panel width', async () => {
    await scrollToFields();
    const m = await shot(
      'After (normal width)',
      '02-after-normal',
      'As shipped: each long-text field starts at its own height (description 14em, acceptance criteria 11em, design 8em, notes 6em) and grows to fit its content, up to 60% of the panel, then scrolls. Labels are at body size, inputs and selects at least 28px, and the dependency type select wide enough for its longest type.',
    );
    assertSized(m, 'normal');
    normalWidth = m.width;
  });

  test('after, at a narrow panel width', async () => {
    // The panel opens in the active editor group (beadPanel.ts, ViewColumn.Active): reopen it in a narrow second group.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('vscode.setEditorLayout', { orientation: 0, groups: [{ size: 0.75 }, { size: 0.25 }] });
    await sleep(800);
    await vscode.commands.executeCommand('workbench.action.focusSecondEditorGroup');
    await vscode.commands.executeCommand('beadweaver.editBead', BEAD);
    await until('the bead form, narrow', () => inForm<boolean>('true'));
    await sleep(2000);
    await scrollToFields();
    const m = await shot(
      'After (narrow width)',
      '03-after-narrow',
      'The same bead with the panel moved to a narrow right-hand editor group: the four-up row wraps, and the long-text fields grow taller to fit the same text on more, shorter lines.',
    );
    assertSized(m, 'narrow');
    assert.ok(normalWidth > 0 && m.width < normalWidth * 0.7, `the narrow form (${m.width}px) is well under the normal one (${normalWidth}px)`);
  });

  suiteTeardown(() => {
    if (steps.length === 0) {
      return;
    }
    const md = [
      '# bw-yzwf.13: the bead form sizes each control to its content',
      '',
      `Captured by \`npm run demo:bead-form-sizing\` in a downloaded VS Code, against a throwaway seeded bw-demo: \`${BEAD}\` is given a description, acceptance criteria, design and notes of the length real beads carry and a \`related\` dependency, then opened with Edit Bead…. Each "Measured" line is read from the webview's own DOM (\`getBoundingClientRect\`, \`getComputedStyle\`) at the moment of the screenshot; the run fails if, after the change, the four long-text fields share a height, an input or select is under 28px, or a label is under 13px.`,
      '',
      ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', s.body, '', `Measured: ${s.measured}.`, '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), md);
  });
});
