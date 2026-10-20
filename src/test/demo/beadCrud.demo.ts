/**
 * The "Bead CRUD from VS Code" demo (bw-yzwf.10, bead CRUD epic's user-point-of-view demo), driven inside the
 * extension host by scripts/demo/run-bead-crud-demo.js. A user creates a child of an epic from the single
 * bead-form panel (bw-yzwf.11 — the QuickPick/InputBox chains this demo recorded the first time are gone),
 * edits its acceptance criteria in that same form and saves, has a save refused because the bead changed
 * elsewhere while the form was open, edits its labels, resolves a label conflict from Needs You, adds and
 * removes a dependency, renames it (typing over the Title field), and deletes it — seeing the dependents
 * warning first on a bead that still has one. Nothing is scripted but the form's own input events and the
 * handful of direct `bd` calls that stand in for "another session" changing the bead concurrently (exactly
 * the scenario `planBeadSave`'s conflict check and Needs You's label-conflict row exist for). The window is
 * captured over the DevTools protocol the runner opened; the bead form itself is driven through its own
 * `vscode-webview` DevTools target (`inForm`, the same technique `decision.demo.ts`'s `inWebview` uses); every
 * write is read back with `bd show`. Writes docs/demos/bead-crud/ (screenshots, walkthrough.md, and the frames
 * the runner turns into bead-crud.mp4).
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const FRAME_EVERY_MS = 500;

const EPIC = 'demo-obs';
const DEP_TARGET = 'demo-obs6'; // a ready, unrelated obs child: safe to add/remove a dependency on
const DEPENDENT = 'demo-obs5'; // made to depend on the new bead, so Delete has a dependent to warn about
const CHILD_TITLE = 'Alert on a greeting cache miss';
const CHILD_DESCRIPTION = 'When the greeting cache (obs2) misses more than expected, raise it as an alert.';
const AC_TEXT = '1. demo-crud bead shows a working create/read/update/delete round trip.';
const AC_LOCAL_EDIT = '1. This edit is made while the bead changes elsewhere, and must never be saved.';
const AC_EXTERNAL = '1. Changed by another session while the form was still open.';
const NEW_LABEL = 'demo-tag';
const RENAMED_TITLE = 'Alert on a greeting cache miss (renamed)';

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];
const checks: string[] = [];
let frameNo = 0;
let recording = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node. */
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

interface Shown {
  id: string;
  title: string;
  status: string;
  priority: number;
  issueType: string;
  labels?: string[];
  acceptance_criteria?: string;
  /** `bd show`'s own shape: each dependency is the nested dependee, keyed by its own `id`, plus `dependency_type`. */
  dependencies?: { id: string; dependency_type: string }[];
}
function show(id: string): Shown {
  const v = JSON.parse(bd('show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}
function findByTitle(title: string): Shown | undefined {
  const all = JSON.parse(bd('list', '--all', '--json', '--limit', '0')) as Shown[];
  return all.find((i) => i.title === title);
}
function exists(id: string): boolean {
  try {
    show(id);
    return true;
  } catch {
    return false;
  }
}

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch {
      // bd briefly locked, or the window busy: try again
    }
    await sleep(300);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** One DevTools-protocol call against the workbench page. */
async function cdp(method: string, params: Record<string, unknown> = {}): Promise<any> {
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const page = list.find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(page.webSocketDebuggerUrl);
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

async function png(): Promise<Buffer> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  return Buffer.from(data, 'base64');
}

/** Frames for the recording: one every FRAME_EVERY_MS while `recording` is set, written as they are taken. */
async function recordFrames(): Promise<void> {
  while (recording) {
    const started = Date.now();
    try {
      fs.writeFileSync(path.join(OUT, 'frames', `${String(frameNo++).padStart(5, '0')}.png`), await png());
    } catch {
      // window busy: skip a frame
    }
    await sleep(Math.max(0, FRAME_EVERY_MS - (Date.now() - started)));
  }
}

async function capture(name: string): Promise<string> {
  await sleep(1000);
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), await png());
  return file;
}
async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body });
}

async function inPage<T>(expression: string): Promise<T> {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
  return r.result.value as T;
}
const WIDGET = `.quick-input-widget:not([style*="display: none"])`;
const quickInputShown = (selector: string) => inPage<boolean>(`!!document.querySelector('${WIDGET} ${selector}')`);
const quickInputText = (selector: string, attr?: string) =>
  inPage<string>(`(() => { const e = document.querySelector('${WIDGET} ${selector}'); return e ? ${attr ? `e.getAttribute('${attr}')` : 'e.textContent'} ?? '' : ''; })()`);

/** Types into the focused quick input the way a keyboard would, a few characters at a time (step 5's Resolve Label Conflict… picker only; every other field in this demo is the bead form, driven through `inForm`). */
async function type(text: string): Promise<void> {
  for (let i = 0; i < text.length; i += 3) {
    await cdp('Input.insertText', { text: text.slice(i, i + 3) });
    await sleep(60);
  }
}
const accept = () => vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');

/** Expands the sidebar section called `name` and collapses the others, so the shot shows it with room to read. */
async function showOnly(name: string): Promise<void> {
  await vscode.commands.executeCommand('notifications.clearAll');
  for (let pass = 0; pass < 2; pass++) {
    await inPage<number>(`(() => { let n = 0; for (const h of document.querySelectorAll('.pane-header')) { const t = h.textContent.trim(); const open = h.getAttribute('aria-expanded') === 'true'; if ((t === ${JSON.stringify(name)}) !== open) { h.click(); n++; } } return n; })()`);
    await sleep(600);
  }
}

/**
 * Runs `expression` against the document of whichever webview target has an element matching `marker` (an
 * expression over `document`), trying every `vscode-webview` DevTools target -- a webview is an out-of-process
 * iframe, and its page sits in a nested `#active-frame` when it has one. Same mechanism as `decision.demo.ts`'s
 * `inWebview`; the bead form (`beadForm.ts`) is the only webview this demo drives.
 */
async function inWebview<T>(marker: string, expression: string): Promise<T> {
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const wrapped = `(async () => { const f = document.querySelector('iframe#active-frame'); const document_ = f ? f.contentDocument : document; if (!document_ || !(${marker})) return { none: true }; return { value: await (async function (document) { return ${expression}; })(document_) }; })()`;
  for (const t of list.filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url))) {
    const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
    const ws = new WS(t.webSocketDebuggerUrl);
    const r = await new Promise<any>((resolve) => {
      ws.onerror = () => resolve(undefined);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: wrapped, returnByValue: true, awaitPromise: true } }));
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
    const v = r?.result?.value;
    if (v && !v.none) {
      return v.value as T;
    }
  }
  throw new Error(`no webview among ${list.map((x) => `${x.type}:${x.url.slice(0, 40)}`).join(', ')} matches ${marker}`);
}

/** The bead form for `id` (edit mode) or the create form (`id` undefined), disambiguated by `data-bead-id`/`data-mode` so two open bead-form tabs are never confused with each other. */
function inForm<T>(id: string | undefined, expr: string): Promise<T> {
  const marker = id ? `document_.querySelector('#bead-form[data-bead-id="${id}"]')` : `document_.querySelector('#bead-form[data-mode="create"]')`;
  return inWebview<T>(marker, expr);
}
const formReady = (id: string | undefined) => until(`the bead form (${id ?? 'create'})`, () => inForm<boolean>(id, 'true'));

/**
 * Runs `mutateExpr` (ending its own statements with `;`), waits a beat, and only if `verifyExpr` still holds
 * then (optionally) clicks Save — all inside one Runtime.evaluate call. The bead store's own file watcher can
 * fire a re-render at any moment, including the narrow window between an edit's `input` event and the host
 * actually registering `editing: true` from it; a re-render landing in that window overwrites the edit with
 * the stored value before the host has anything to hold it back with (the same unsaved-edit-clobbering
 * `editing` exists to prevent, just not always in time). A *second* round trip to check back would itself race
 * a reload between the two calls, so mutate/verify/save all run in one JS turn, retried as a whole until the
 * edit survives unclobbered; this demo's own writes (several `bd update` calls, plus every save) make that
 * window far more likely to be hit than an ordinary human typing at human speed would.
 */
async function atomicEdit(id: string | undefined, mutateExpr: string, verifyExpr: string, thenSave: boolean): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const ok = await inForm<boolean>(
        id,
        `(async () => { ${mutateExpr} await new Promise((r) => setTimeout(r, 300)); if (!(${verifyExpr})) { return false; } ${thenSave ? "document.getElementById('bf-save').click();" : ''} return true; })()`,
      );
      if (ok) {
        return;
      }
    } catch (err) {
      // The webview's own iframe (`#active-frame`) can still be loading when this races a fresh panel
      // (e.g. right after `formReady` itself just started passing); treat a transient "no webview found" the
      // same as a failed verify and retry, instead of letting it fail the whole edit on the first attempt.
      lastErr = err;
    }
    await sleep(300);
  }
  throw new Error(`edit did not stick (repeatedly clobbered by a background re-render, or the webview never became available: ${lastErr}): ${mutateExpr}`);
}
/** Braced so joining several of these in one statement list (`multiFieldMutate`) doesn't redeclare `el`. */
const fieldMutate = (fieldId: string, value: string) =>
  `{ const el = document.getElementById(${JSON.stringify(fieldId)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }`;
const fieldVerify = (fieldId: string, value: string) => `(() => { const el = document.getElementById(${JSON.stringify(fieldId)}); return !!el && el.value === ${JSON.stringify(value)}; })()`;
const multiFieldMutate = (fields: readonly (readonly [string, string])[]) => fields.map(([f, v]) => fieldMutate(f, v)).join(' ');
const multiFieldVerify = (fields: readonly (readonly [string, string])[]) => fields.map(([f, v]) => fieldVerify(f, v)).join(' && ');
/** Sets one or more fields' values and fires `input`/`change` on each, the events `FORM_SCRIPT`'s editing tracker and the save handler listen for. Leaves the save click to a later, explicit step (there is usually an "unsaved" screenshot in between), so this alone only guards against the edit itself being lost, not the gap before Save is clicked — `saveFields` closes that second gap. */
const setFields = (id: string | undefined, fields: readonly (readonly [string, string])[]) => atomicEdit(id, multiFieldMutate(fields), multiFieldVerify(fields), false);
/** Re-applies one or more fields' values (idempotent if they already held) and clicks Save in the same breath, so nothing can be clobbered in the gap between "edit confirmed" and "Save clicked" (the screenshot taken in between, in every step that takes one, is exactly that gap). */
const saveFields = (id: string | undefined, fields: readonly (readonly [string, string])[]) => atomicEdit(id, multiFieldMutate(fields), multiFieldVerify(fields), true);
const setField = (id: string | undefined, fieldId: string, value: string) => setFields(id, [[fieldId, value]]);
const saveField = (id: string | undefined, fieldId: string, value: string) => saveFields(id, [[fieldId, value]]);

async function clickButton(id: string | undefined, buttonId: string): Promise<void> {
  const ok = await inForm<boolean>(id, `(() => { const b = document.getElementById(${JSON.stringify(buttonId)}); if (!b) return false; b.click(); return true; })()`);
  assert.ok(ok, `no #${buttonId} in the bead form`);
}
const depRowMutate = (depType: string, depId: string) =>
  `document.getElementById('bf-add-dep').click(); const rows = document.querySelectorAll('[data-dep-row]'); const row = rows[rows.length - 1]; const t = row.querySelector('[data-dep-type]'); t.value = ${JSON.stringify(depType)}; t.dispatchEvent(new Event('change', { bubbles: true })); const i = row.querySelector('[data-dep-id]'); i.value = ${JSON.stringify(depId)}; i.dispatchEvent(new Event('input', { bubbles: true }));`;
const hasDepRowExpr = (depId: string) => `[...document.querySelectorAll('[data-dep-row]')].some((r) => r.querySelector('[data-dep-id]').value === ${JSON.stringify(depId)})`;
/** Adds a dependency row and types it in (`atomicEdit`'s race: a structural DOM change is just as exposed as a field value is). */
const addDependencyRow = (id: string | undefined, depType: string, depId: string) => atomicEdit(id, depRowMutate(depType, depId), hasDepRowExpr(depId), false);
/** Adds a dependency row, types it in, and clicks Save in the same breath (`saveField`'s reasoning). */
const addDependencyRowAndSave = (id: string | undefined, depType: string, depId: string) => atomicEdit(id, depRowMutate(depType, depId), hasDepRowExpr(depId), true);

const removeDepRowMutate = (depId: string) =>
  `const row = [...document.querySelectorAll('[data-dep-row]')].find((r) => r.querySelector('[data-dep-id]').value === ${JSON.stringify(depId)}); if (row) { row.querySelector('[data-remove-dep]').click(); document.getElementById('bead-form').dispatchEvent(new Event('input', { bubbles: true })); }`;
const noDepRowExpr = (depId: string) => `!${hasDepRowExpr(depId)}`;
/**
 * Removes the dependency row for `depId`, then fires a synthetic `input` on the form itself: `FORM_SCRIPT`'s
 * `editing` tracker only listens for real `input`/`change` (field edits), not a row's own removal, so without
 * this the removal is an unsaved DOM-only change the next re-render would silently discard before Save is ever
 * clicked (`atomicEdit`'s race).
 */
const removeDependencyRow = (id: string | undefined, depId: string) => atomicEdit(id, removeDepRowMutate(depId), noDepRowExpr(depId), false);
/** Removes the dependency row for `depId` and clicks Save in the same breath (`saveField`'s reasoning). */
const removeDependencyRowAndSave = (id: string | undefined, depId: string) => atomicEdit(id, removeDepRowMutate(depId), noDepRowExpr(depId), true);

const bannerVisible = (id: string | undefined) => inForm<boolean>(id, `document.getElementById('bead-form-banner').style.display === 'block'`);
const bannerText = (id: string | undefined) => inForm<string>(id, `document.getElementById('bead-form-banner').innerText`);

suite('Bead CRUD from VS Code demo', function () {
  this.bail(true);
  let childId: string;

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-bead-crud-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    recording = true;
    void recordFrames();
    await sleep(2000);
  });

  test('1. create a child of the epic, from the bead form', async () => {
    await vscode.commands.executeCommand('beadweaver.epics.focus');
    await showOnly('All Issues');
    await sleep(1500);
    await step('The epic before', '01a-epic-before', `"${EPIC}" (Observability) is one of the epics seeded in this throwaway workspace; it has no child of its own yet called "${CHILD_TITLE}".`);

    await vscode.commands.executeCommand('beadweaver.newChildBead', EPIC);
    await formReady(undefined);
    await sleep(1000);
    await step(
      'New Child Bead…: one form, parent already fixed',
      '01b-create-form',
      `"Beadweaver: New Child Bead…" on "${EPIC}" opens the bead form in create mode: every field at once, the Parent field pre-filled with "${EPIC}" and disabled (bw-yzwf.11 AC — no separate title/type/priority/description prompts).`,
    );
    await setFields(undefined, [
      ['bf-title', CHILD_TITLE],
      ['bf-description', CHILD_DESCRIPTION],
    ]);
    await sleep(500);
    await step('Filled in, unsaved', '01c-create-filled', `Title and description typed directly into the form; type (task) and priority (P2) are left at their defaults.`);
    await saveFields(undefined, [
      ['bf-title', CHILD_TITLE],
      ['bf-description', CHILD_DESCRIPTION],
    ]);
    await until('the new child in bd', () => findByTitle(CHILD_TITLE) !== undefined);
    childId = findByTitle(CHILD_TITLE)!.id;
    await formReady(childId);
    await sleep(1500);
    await step('Created', '01d-created', `Create wrote the bead as \`${childId}\`, parented to \`${EPIC}\`; the form switched from create mode to editing \`${childId}\` in place, and the Issues tree redrew with no manual refresh.`);
    const s = show(childId);
    assert.strictEqual(s.status, 'open');
    assert.strictEqual(s.priority, 2);
    assert.ok(s.dependencies?.some((d) => d.id === EPIC && d.dependency_type === 'parent-child'));
    checks.push(`created: \`bd show ${childId}\` → title "${s.title}", parent-child dependency on \`${EPIC}\``);
  });

  test('2. edit its acceptance criteria in the form, and save', async () => {
    await setField(childId, 'bf-acceptanceCriteria', AC_TEXT);
    await sleep(500);
    await step('Acceptance criteria: typed, unsaved', '02a-ac-typed', `"${childId}"'s form, still the same open tab: the Acceptance criteria field was typed, not pasted; nothing is written until Save.`);
    await saveField(childId, 'bf-acceptanceCriteria', AC_TEXT);
    await until('the save to land', () => show(childId).acceptance_criteria === AC_TEXT);
    await sleep(1500);
    await step('Saved', '02b-ac-saved', 'Save wrote the field straight to the bead store.');
    assert.strictEqual(show(childId).acceptance_criteria, AC_TEXT);
    checks.push(`acceptance criteria edited and saved: \`bd show ${childId}\` → acceptance_criteria "${AC_TEXT}"`);
  });

  test('3. a refused stale save', async () => {
    await setField(childId, 'bf-acceptanceCriteria', AC_LOCAL_EDIT);
    await sleep(500);
    // Another session (modelled here as a direct `bd update`, exactly the case `planBeadSave`'s doc comment
    // names) changes the stored value while the form, still open from step 2, carries an unsaved local edit.
    bd('update', childId, '--acceptance', AC_EXTERNAL);
    await sleep(500);
    await step(
      'Edited locally while changed elsewhere',
      '03a-stale-typed',
      `\`${childId}\`'s acceptance criteria was changed elsewhere (another session) while this form, still open from step 2, carries a local, unsaved edit. The form has no way to know yet; its unsaved edit survives the external change instead of being silently overwritten.`,
    );
    await saveField(childId, 'bf-acceptanceCriteria', AC_LOCAL_EDIT);
    await until('the conflict banner', () => bannerVisible(childId));
    const banner = await bannerText(childId);
    await step(
      'The save is refused',
      '03b-conflict',
      `Save refuses to overwrite a value that changed since the form was opened: "${banner}" (bw-yzwf.11's \`planBeadSave\` — a field touched in the form and changed in the store since are a conflict, never a write).`,
    );
    assert.ok(banner.toLowerCase().includes('acceptancecriteria'), `conflict banner does not name the field: ${banner}`);
    const s = show(childId);
    assert.strictEqual(s.acceptance_criteria, AC_EXTERNAL);
    checks.push(`stale save refused: \`bd show ${childId}\` → acceptance_criteria "${s.acceptance_criteria}" (the externally changed value, not the form's unsaved edit)`);

    // Leave the field holding the demo's own value again, as step 2 left it, before the rest of the walkthrough.
    await formReady(childId);
    await saveField(childId, 'bf-acceptanceCriteria', AC_TEXT);
    await until('the field restored', () => show(childId).acceptance_criteria === AC_TEXT);
  });

  test('4. edit its labels', async () => {
    await formReady(childId);
    await setField(childId, 'bf-labels', NEW_LABEL);
    await sleep(500);
    await step('Labels: typed', '04a-labels-typed', `The Labels field takes a comma-separated list; "${NEW_LABEL}" was typed in (\`${childId}\` has none yet).`);
    await saveField(childId, 'bf-labels', NEW_LABEL);
    await until('the label applied', () => (show(childId).labels ?? []).includes(NEW_LABEL));
    await sleep(1500);
    await step('Applied', '04b-labels-applied', `\`${childId}\` now carries "${NEW_LABEL}".`);
    const s = show(childId);
    assert.ok((s.labels ?? []).includes(NEW_LABEL));
    checks.push(`label added: \`bd show ${childId}\` → labels [${(s.labels ?? []).join(', ')}]`);
  });

  test('5. resolve a label conflict from Needs You', async () => {
    // A bug elsewhere (bw-yyag) is the only way this happens for real: more than one dispatch-* label at
    // once. Modelled directly, the same way setup-demo-state.js stages dispatch states for a static capture.
    // Unaffected by bw-yzwf.11: Resolve Label Conflict… is still its own command, still a QuickPick
    // (dispatchCommands.ts's `pickLabelToKeep`), not folded into the bead form.
    bd('update', childId, '--add-label', 'dispatch-running');
    bd('update', childId, '--add-label', 'dispatch-needs-merge');
    await vscode.commands.executeCommand('beadweaver.refreshDispatch');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await showOnly('Active Beads');
    await sleep(2500);
    await step('Needs You flags it', '05a-needs-you', `\`${childId}\` carries two \`dispatch-*\` labels at once, which the lifecycle never does on its own; Active Beads surfaces it under Needs you → Check on it.`);

    const running = vscode.commands.executeCommand('beadweaver.resolveLabelConflict', childId);
    await until('the resolve picker', () => quickInputShown('.monaco-list-row'));
    await sleep(600);
    await step('Resolve Label Conflict…', '05b-resolve-picker', 'Each dispatch-* label is offered with what it means; the others are removed once one is chosen.');
    await type('dispatch-needs-merge');
    await accept();
    await until('one dispatch label left', () => (show(childId).labels ?? []).filter((l) => l.startsWith('dispatch-')).length === 1);
    await sleep(1500);
    await step('Resolved', '05c-resolved', `\`${childId}\` carries exactly one dispatch-* label again: \`dispatch-needs-merge\`.`);
    await running;
    const s = show(childId);
    const dispatchLabels = (s.labels ?? []).filter((l) => l.startsWith('dispatch-'));
    assert.deepStrictEqual(dispatchLabels, ['dispatch-needs-merge']);
    checks.push(`label conflict resolved: \`bd show ${childId}\` → labels [${(s.labels ?? []).join(', ')}]`);

    // Clear it again: a "manual" dispatch-* label left on a bead with no real session would otherwise confuse
    // every later step and screenshot (Needs You, the bead panel's state badge).
    bd('update', childId, '--remove-label', 'dispatch-needs-merge');
    await until('the label cleared', () => !(show(childId).labels ?? []).includes('dispatch-needs-merge'));
  });

  test('6. add and remove a dependency', async () => {
    await vscode.commands.executeCommand('beadweaver.editBead', childId);
    await formReady(childId);
    await addDependencyRow(childId, 'related', DEP_TARGET);
    await sleep(500);
    await step('Dependencies: a row added, unsaved', '06a-add-dep', `"Add dependency" on \`${childId}\`'s form adds a type + id row; \`${DEP_TARGET}\` (a ready, unrelated child of the same epic) was typed into it.`);
    await addDependencyRowAndSave(childId, 'related', DEP_TARGET);
    await until('the dependency added', () => (show(childId).dependencies ?? []).some((d) => d.id === DEP_TARGET));
    await sleep(1500);
    await step('Added', '06b-added', `\`${childId}\` now depends on \`${DEP_TARGET}\` ("related").`);
    assert.ok((show(childId).dependencies ?? []).some((d) => d.id === DEP_TARGET && d.dependency_type === 'related'));
    checks.push(`dependency added: \`bd show ${childId}\` → depends on ${DEP_TARGET} (related)`);

    await removeDependencyRow(childId, DEP_TARGET);
    await sleep(500);
    await step('Dependencies: removed, unsaved', '06c-remove-dep', `Its "Remove" button drops the row; \`${EPIC}\` stays \`${childId}\`'s parent either way, since that is also the Parent field above, not only this table's own parent-child row.`);
    await removeDependencyRowAndSave(childId, DEP_TARGET);
    await until('the dependency removed', () => !(show(childId).dependencies ?? []).some((d) => d.id === DEP_TARGET));
    await sleep(1500);
    await step('Removed', '06d-removed', `The dependency on \`${DEP_TARGET}\` is gone; the parent-child link to \`${EPIC}\` is unaffected.`);
    const s = show(childId);
    assert.ok(!(s.dependencies ?? []).some((d) => d.id === DEP_TARGET));
    assert.ok((s.dependencies ?? []).some((d) => d.id === EPIC && d.dependency_type === 'parent-child'));
    checks.push(`dependency removed: \`bd show ${childId}\` → no longer depends on ${DEP_TARGET}`);
  });

  test('7. rename it', async () => {
    await formReady(childId);
    await setField(childId, 'bf-title', RENAMED_TITLE);
    await sleep(500);
    await step('Title: typed over, unsaved', '07a-rename-typed', `Renaming is editing the Title field like any other, then Save — there is no separate Rename Bead… command any more. Typed: "${RENAMED_TITLE}".`);
    await saveField(childId, 'bf-title', RENAMED_TITLE);
    await until('the rename to land', () => show(childId).title === RENAMED_TITLE);
    await sleep(1500);
    await step('Renamed', '07b-renamed', `\`${childId}\` is now titled "${RENAMED_TITLE}".`);
    assert.strictEqual(show(childId).title, RENAMED_TITLE);
    checks.push(`renamed: \`bd show ${childId}\` → title "${RENAMED_TITLE}"`);
  });

  test('8. delete it, seeing the dependents warning first', async () => {
    // Give the bead a dependent, so the delete confirmation has something to warn about: edited from
    // DEPENDENT's own form (a dependency is only editable from the bead that holds it).
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.editBead', DEPENDENT);
    await formReady(DEPENDENT);
    await addDependencyRowAndSave(DEPENDENT, 'related', childId);
    await until(`${DEPENDENT} depends on the bead`, () => (show(DEPENDENT).dependencies ?? []).some((d) => d.id === childId));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');

    await vscode.commands.executeCommand('beadweaver.deleteIssue', childId);
    await formReady(childId);
    await clickButton(childId, 'bf-delete');
    await until('the delete confirm banner', () => bannerVisible(childId));
    await sleep(600);
    const warning = await bannerText(childId);
    await step('Delete…: the dependents warning', '08a-delete-warning', `Delete… on \`${childId}\`'s form names what the delete would affect before asking: "${warning}" — \`${DEPENDENT}\` shows up as a dependent.`);
    assert.ok(warning.includes(DEPENDENT), `delete confirmation does not name the dependent: ${warning}`);
    await clickButton(childId, 'bf-confirm-no'); // cancel: do not delete yet
    await until('cancelled, still there', () => exists(childId));
    await sleep(1500);
    await step('Cancelled', '08b-cancelled', `Cancel dismissed the confirm banner; \`${childId}\` still exists.`);
    checks.push(`delete warned of the dependent and was cancelled: confirmation text included "${DEPENDENT}"; \`bd show ${childId}\` still succeeds`);

    // Clear the dependent, then delete for real.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.editBead', DEPENDENT);
    await formReady(DEPENDENT);
    await removeDependencyRowAndSave(DEPENDENT, childId);
    await until(`${DEPENDENT} no longer depends on the bead`, () => !(show(DEPENDENT).dependencies ?? []).some((d) => d.id === childId));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');

    await vscode.commands.executeCommand('beadweaver.deleteIssue', childId);
    await formReady(childId);
    await clickButton(childId, 'bf-delete');
    await until('the delete confirm banner', () => bannerVisible(childId));
    await sleep(600);
    const warning2 = await bannerText(childId);
    assert.ok(!warning2.includes(DEPENDENT), `delete confirmation still names a dependent that was removed: ${warning2}`);
    await clickButton(childId, 'bf-confirm-yes');
    await until('deleted', () => !exists(childId));
    await sleep(1500);
    await step('Deleted', '08c-deleted', `With no dependent left, the same Delete… no longer names one; \`${childId}\` is gone: \`bd show ${childId}\` now fails.`);
    assert.ok(!exists(childId));
    checks.push(`deleted: \`bd show ${childId}\` now fails (the bead no longer exists)`);
  });

  suiteTeardown(() => {
    recording = false;
    if (!OUT || steps.length === 0) {
      return;
    }
    const lines = [
      '# Demo: bead CRUD from VS Code',
      '',
      '> **Nothing is scripted but the form\'s own input events (step 1, 2, 3, 4, 6, 7, 8) and a handful of',
      '> direct `bd` calls that stand in for "another session" (step 3, step 5, step 8) — exactly the',
      "> concurrent-change cases `planBeadSave`'s conflict check and Needs You's label-conflict row exist to",
      '> handle.** The real extension, the real `bd` and a real VS Code window. The workspace is a throwaway',
      '> `bw-demo` seeded fresh for this run ([docs/testing.md](../../testing.md)); this repo\'s own live bead',
      '> store is never touched (checked by the runner before and after).',
      '',
      `Generated by \`npm run demo:bead-crud\` on ${new Date().toISOString().slice(0, 10)} from a freshly seeded, throwaway bw-demo ("complex" scenario). Recording: [bead-crud.mp4](bead-crud.mp4).`,
      '',
      '> **Watch it in VLC.** Open `bead-crud.mp4` in [VLC](https://www.videolan.org/), the recommended player for demo recordings.',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    lines.push('## Read-back from bd', '', ...checks.map((c) => `- ${c}`), '');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
