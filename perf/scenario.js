'use strict';
/*
 * Extension-host scenario for the launch-by-id perf capture (run.js). For each iteration {via, id} it does what the
 * human does, with real input events over the window's DevTools port, and marks the wall clock at every step:
 *   copy id -> click a search entry point -> super bar (quick pick) shown -> paste -> Enter -> Dispatch panel visible ->
 *   card present / selected / in view -> right-click the card -> context menu -> Start Bead… -> "Starting" shown -> launched
 * A step that does not happen within its timeout is recorded as such, and the human's own recovery is replayed
 * (open the bead with Show Bead; run the search again) so the rest of the sequence is still measured.
 * The whole window is traced (Chromium Tracing on the browser target) per iteration; each step is also a
 * performance.mark in the workbench page, so it shows in the trace as a User Timing mark.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const vscode = require('vscode');

const PORT = Number(process.env.BW_DEMO_DEBUG_PORT);
const OUT = process.env.BW_PERF_OUT;
const WS_PATH = process.env.BW_DEMO_PATH;
const ITERATIONS = JSON.parse(process.env.BW_PERF_ITERATIONS || '[]');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WS = globalThis.WebSocket;

class Cdp {
  static async open(url) {
    const c = new Cdp();
    c.ws = new WS(url);
    c.next = 1;
    c.pending = new Map();
    c.listeners = [];
    await new Promise((res, rej) => {
      c.ws.onopen = res;
      c.ws.onerror = () => rej(new Error(`DevTools socket failed: ${url}`));
    });
    c.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && c.pending.has(m.id)) {
        const p = c.pending.get(m.id);
        c.pending.delete(m.id);
        m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
      } else if (m.method) {
        for (const l of c.listeners) l(m);
      }
    };
    return c;
  }
  send(method, params = {}) {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  once(method) {
    return new Promise((res) => {
      const l = (m) => {
        if (m.method === method) {
          this.listeners = this.listeners.filter((x) => x !== l);
          res(m.params);
        }
      };
      this.listeners.push(l);
    });
  }
  close() {
    try { this.ws.close(); } catch { /* gone */ }
  }
}

const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
let page; // the workbench page session, reused
async function workbench() {
  if (!page) {
    const t = (await targets()).find((x) => x.type === 'page' && /workbench/.test(x.url));
    page = await Cdp.open(t.webSocketDebuggerUrl);
  }
  return page;
}
async function inPage(expression) {
  const r = await (await workbench()).send('Runtime.evaluate', { expression, returnByValue: true });
  return r.result?.value;
}
const frameSessions = new Map();
/** `body` over `d` (the webview's own document) in every webview whose document matches `marker`; first non-null value. */
async function inWebview(marker, body) {
  const expression = `(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; if (!d || !(${marker})) return null; ${body} })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url) && x.webSocketDebuggerUrl)) {
    try {
      let s = frameSessions.get(t.webSocketDebuggerUrl);
      if (!s) {
        s = await Cdp.open(t.webSocketDebuggerUrl);
        frameSessions.set(t.webSocketDebuggerUrl, s);
      }
      const r = await Promise.race([s.send('Runtime.evaluate', { expression, returnByValue: true }), sleep(2000).then(() => ({}))]);
      const v = r.result?.value;
      if (v !== null && v !== undefined) return v;
    } catch {
      frameSessions.delete(t.webSocketDebuggerUrl);
    }
  }
  return undefined;
}
const DISPATCH = `d.querySelector('.tabs[role=tablist]')`;
const STRIP = `d.querySelector('.search-input')`;

async function click(x, y, button = 'left') {
  const p = await workbench();
  await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 });
  await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
}
async function key(k, code, vk, text) {
  const p = await workbench();
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
}
async function shot(name) {
  try {
    const { data } = await (await workbench()).send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, 'shots', `${name}.png`), Buffer.from(data, 'base64'));
  } catch { /* a screenshot is not a step */ }
}
/** Polls `fn` every `every` ms until it returns a truthy value; that value, or undefined after `ms`. */
async function poll(fn, ms, every = 25) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch { /* not there yet */ }
    await sleep(every);
  }
  return undefined;
}
const bdShow = (id) => new Promise((res) => execFile(process.env.BW_PERF_BD || 'bd', ['show', id, '--json'], { cwd: WS_PATH }, (err, out) => {
  try { const v = JSON.parse(out); res(Array.isArray(v) ? v[0] : v); } catch { res(undefined); }
}));

/** The rect, in workbench coordinates, of `selector` inside the webview matching `marker`. */
async function webviewRect(marker, selector) {
  const inner = await inWebview(marker, `const e = d.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, vw: (f ? f.contentWindow : window).innerWidth, vh: (f ? f.contentWindow : window).innerHeight };`);
  if (!inner) return undefined;
  // The webview's outer iframe in the workbench: the visible one whose size matches the frame's viewport.
  const outer = await inPage(`(() => { const all = [...document.querySelectorAll('iframe.webview, .webview iframe, iframe[class*=webview]')].map(f => f.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
    const m = all.filter(r => Math.abs(r.width - ${inner.vw}) < 3 && Math.abs(r.height - ${inner.vh}) < 3); return (m.length ? m : all).map(r => ({ x: r.x, y: r.y, w: r.width, h: r.height })); })()`);
  if (!outer || !outer.length) return undefined;
  const o = outer[0];
  return { x: o.x + inner.x, y: o.y + inner.y, w: inner.w, h: inner.h, inView: inner.y >= 0 && inner.x >= 0 && inner.y + inner.h <= inner.vh && inner.x + inner.w <= inner.vw };
}

async function startRendererTrace() {
  const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const b = await Cdp.open(ver.webSocketDebuggerUrl);
  await b.send('Tracing.start', {
    transferMode: 'ReturnAsStream',
    traceConfig: {
      recordMode: 'recordContinuously',
      includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'blink.user_timing', 'toplevel', 'v8.execute', 'blink', 'loading', 'latencyInfo', 'input', 'disabled-by-default-v8.cpu_profiler', 'ipc', 'mojom'],
    },
  });
  return b;
}
async function stopRendererTrace(b, file) {
  const done = b.once('Tracing.tracingComplete');
  await b.send('Tracing.end');
  const { stream } = await done;
  const out = fs.openSync(file, 'w');
  for (;;) {
    const r = await b.send('IO.read', { handle: stream, size: 4 * 1024 * 1024 });
    fs.writeSync(out, r.base64Encoded ? Buffer.from(r.data, 'base64') : r.data);
    if (r.eof) break;
  }
  fs.closeSync(out);
  await b.send('IO.close', { handle: stream });
  b.close();
}

async function iteration(n, { via, id }) {
  const t0 = Date.now();
  const steps = [];
  const notes = [];
  const mark = async (name, ok = true) => {
    const ms = Date.now() - t0;
    steps.push({ step: name, ms, ok });
    console.log(`  [${n}] ${String(ms).padStart(6)} ms  ${ok ? '' : 'MISSED '}${name}`);
    await inPage(`performance.mark(${JSON.stringify(`bw:${n}:${name}`)}); console.timeStamp(${JSON.stringify(`bw:${n}:${name}`)})`).catch(() => undefined);
  };

  // 1. copy the id
  await vscode.env.clipboard.writeText(id);
  await mark('copied');

  // 2-4. entry point -> super bar -> paste -> Enter
  const search = async (attempt) => {
    if (via === 'toolbar') {
      const r = await inPage(`(() => { const a = [...document.querySelectorAll('.pane-header .actions a.action-label, .title-actions a.action-label')].filter(e => /Show Bead/.test(e.getAttribute('aria-label') || e.title || '')).map(e => e.getBoundingClientRect()).find(r => r.width > 0);
        return a ? { x: a.x + a.width / 2, y: a.y + a.height / 2 } : null; })()`);
      if (r) {
        await click(r.x, r.y);
        await mark(`clicked Show Bead icon${attempt}`);
      } else {
        notes.push('no Show Bead… icon visible in a view header: ran beadweaver.showBead');
        void vscode.commands.executeCommand('beadweaver.showBead');
        await mark(`ran Show Bead… (no icon)${attempt}`, false);
      }
      const shown = await poll(() => inPage(`(() => { const w = document.querySelector('.quick-input-widget'); return !!w && w.style.display !== 'none' && w.offsetHeight > 0; })()`), 15000);
      await mark(`super bar shown${attempt}`, !!shown);
      const rows = await poll(() => inPage(`document.querySelectorAll('.quick-input-widget .monaco-list-row').length`), 15000);
      await mark(`super bar populated (${rows ?? 0} rows)${attempt}`, !!rows);
      await shot(`${n}-a-superbar${attempt}`);
      await (await workbench()).send('Input.insertText', { text: id });
      await mark(`pasted${attempt}`);
      const top = await poll(() => inPage(`(() => { const r = document.querySelector('.quick-input-widget .monaco-list-row'); return r && r.textContent.includes(${JSON.stringify(id)}) ? r.textContent.trim().slice(0, 120) : null; })()`), 10000);
      await mark(`list filtered to the id${attempt}`, !!top);
      const active = await inPage(`!!document.querySelector('.quick-input-widget .monaco-list-row.focused')`);
      if (!active) notes.push(`attempt${attempt}: after pasting, no row in the super bar is focused, so Enter accepts nothing`);
      await shot(`${n}-b-pasted${attempt}`);
      await key('Enter', 'Enter', 13, '\r');
      await mark(`Enter${active ? '' : ' (no row focused)'}${attempt}`);
    } else {
      const ok = await poll(() => inWebview(STRIP, `const i = d.querySelector('.search-input'); i.focus(); i.select(); return true;`), 15000);
      await mark(`focused sidebar search box${attempt}`, !!ok);
      await key('Backspace', 'Backspace', 8);
      await (await workbench()).send('Input.insertText', { text: id });
      await mark(`pasted${attempt}`);
      await key('Enter', 'Enter', 13, '\r');
      await mark(`Enter${attempt}`);
    }
  };
  await search('');

  // 5-6. Dispatch panel, card, selected, in view
  const panel = await poll(() => inWebview(DISPATCH, 'return true;'), 20000);
  await mark('Dispatch panel visible', !!panel);
  if (!panel) {
    await shot(`${n}-c-no-panel`);
    notes.push('Dispatch panel did not open within 20 s: opened the bead with beadweaver.showBead <id> (the human navigates by hand)');
    void vscode.commands.executeCommand('beadweaver.showBead', id);
    await poll(() => inWebview(DISPATCH, 'return true;'), 30000);
    await mark('Dispatch panel visible (after fallback)');
  }
  const card = `[data-id="${id}"]`;
  const cardState = () => inWebview(DISPATCH, `const e = d.querySelector('button${card}'); if (!e) return null; const r = e.getBoundingClientRect(); const W = (f ? f.contentWindow : window);
    return { selected: e.classList.contains('selected'), inView: r.y >= 0 && r.x >= 0 && r.bottom <= W.innerHeight && r.right <= W.innerWidth, cls: e.className, label: e.getAttribute('aria-label') };`);
  const notifications = () => inPage(`[...document.querySelectorAll('.notification-list-item-message')].map(m => m.textContent.trim())`);
  const present = await poll(cardState, 20000);
  await mark('card rendered', !!present);
  let sel = await poll(async () => { const s = await cardState(); return s && s.selected ? s : null; }, 10000);
  await mark('card selected', !!sel);
  let vis = await poll(async () => { const s = await cardState(); return s && s.selected && s.inView ? s : null; }, 5000);
  await mark('card scrolled into view', !!vis);
  await shot(`${n}-d-panel`);
  if (!vis) {
    notes.push(`card not selected+in view (selected=${!!sel}, last state ${JSON.stringify(await cardState())}): ran the search again`);
    await search(' (2nd)');
    sel = await poll(async () => { const s = await cardState(); return s && s.selected ? s : null; }, 10000);
    await mark('card selected (2nd)', !!sel);
    vis = await poll(async () => { const s = await cardState(); return s && s.selected && s.inView ? s : null; }, 5000);
    await mark('card scrolled into view (2nd)', !!vis);
    await shot(`${n}-d-panel-2nd`);
  }

  // 7. context menu on the card
  const rect = await webviewRect(DISPATCH, `button${card}`);
  if (!rect) {
    notes.push('could not locate the card on screen: launched with beadweaver.launchBead <id>');
    await mark('card located', false);
    void vscode.commands.executeCommand('beadweaver.launchBead', id);
  } else {
    await click(rect.x + Math.min(40, rect.w / 2), rect.y + rect.h / 2, 'right');
    await mark('right-clicked card');
    const item = await poll(() => inPage(`(() => { const items = [...document.querySelectorAll('.context-view .monaco-menu .action-item, .monaco-menu-container .action-item')];
      const it = items.find(i => /Start Bead/.test(i.textContent)); if (!it) return null; const r = it.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2, n: items.length } : null; })()`), 10000);
    await mark(`context menu shown${item ? ` (${item.n} items)` : ''}`, !!item);
    await shot(`${n}-e-menu`);
    // 8. launch
    if (item) {
      await click(item.x, item.y);
    } else {
      notes.push('no Start Bead… item in a DOM context menu: launched with beadweaver.launchBead <id>');
      await key('Escape', 'Escape', 27);
      void vscode.commands.executeCommand('beadweaver.launchBead', id);
    }
    await mark('clicked Start Bead…', !!item);
  }
  const pending = await poll(async () => { const s = await cardState(); return s && /pending-sling|sling-failed|live|state-in-session/.test(s.cls) ? s : null; }, 30000);
  await mark(pending && /sling-failed/.test(pending.cls) ? 'card shows Not started' : 'card shows Starting…', !!pending && !/sling-failed/.test(pending.cls));
  const settled = await poll(async () => {
    const s = await cardState();
    if (s && /sling-failed/.test(s.cls)) return { failed: true, s };
    return (await bdShow(id))?.status === 'in_progress' ? { failed: false, s } : null;
  }, 120000, 250);
  if (settled?.failed) {
    notes.push(`launch refused: card says "${settled.s.label}"`);
    await mark('launch refused', false);
  } else {
    await mark('bd says in_progress', !!settled);
    const live = await poll(async () => { const s = await cardState(); return s && /live|state-in-session/.test(s.cls) && !/pending-sling/.test(s.cls) ? s.cls : null; }, 60000, 100);
    await mark('card shows in session', !!live);
  }
  const shown = await notifications().catch(() => []);
  if (shown && shown.length) notes.push(`notifications: ${shown.join(' | ')}`);
  const last = await cardState().catch(() => undefined);
  notes.push(`card at end: ${last ? last.label : '(not rendered)'}`);
  await shot(`${n}-f-launched`);
  return { n, via, id, steps, notes, totalMs: Date.now() - t0 };
}

async function run() {
  const results = [];
  // VS Code refuses modal dialogs in an extension test run; the one-time first-session disclosure is answered Continue,
  // as the repo's own demos do (src/test/demo/walkAway.demo.ts). A human clicks it once, ever.
  const original = vscode.window.showWarningMessage;
  vscode.window.showWarningMessage = (message, ...rest) =>
    /^Before Beadweaver starts its first AI session$/.test(message) ? Promise.resolve('Continue') : original(message, ...rest);
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
  // Wait until the cockpit has read the store: the sidebar strip shows something other than "Reading beads…".
  const tReady = Date.now();
  await poll(() => inWebview(STRIP, `const n = d.querySelector('.strip-page .text, .strip-page .note'); return n && !/Reading beads/.test(n.textContent) ? true : null;`), 180000, 250);
  console.log(`cockpit ready ${Date.now() - tReady} ms after the sidebar opened`);
  await sleep(5000); // let start-up work (first refresh, exports, polls) settle before measuring
  for (let i = 0; i < ITERATIONS.length; i++) {
    const it = ITERATIONS[i];
    console.log(`iteration ${i + 1}: via ${it.via}, bead ${it.id}`);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(3000);
    let tracer;
    try {
      tracer = await startRendererTrace();
    } catch (e) {
      console.log(`  renderer tracing unavailable: ${e.message}`);
    }
    let r;
    try {
      r = await iteration(i + 1, it);
    } catch (e) {
      r = { n: i + 1, ...it, error: String(e && e.stack || e) };
      console.log(`  iteration failed: ${r.error}`);
    }
    if (tracer) {
      try { await stopRendererTrace(tracer, path.join(OUT, `renderer-trace-${i + 1}-${it.via}-${it.id}.json`)); } catch (e) { console.log(`  trace not saved: ${e.message}`); }
    }
    results.push(r);
    fs.writeFileSync(path.join(OUT, 'steps.json'), JSON.stringify(results, null, 2));
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    await sleep(3000);
  }
  const md = ['# Launch a bead by id: step timings', '', `Workspace: a copy of beadweaver's ${'bead store'} (server-mode Dolt). Times are ms since the id was copied.`, ''];
  for (const r of results) {
    md.push(`## ${r.n}. via ${r.via}, ${r.id}${r.totalMs ? ` (${(r.totalMs / 1000).toFixed(1)} s total)` : ''}`, '', '| ms | Δ ms | step |', '|---:|---:|---|');
    let prev = 0;
    for (const s of r.steps ?? []) {
      md.push(`| ${s.ms} | ${s.ms - prev} | ${s.ok ? '' : '**MISSED** '}${s.step} |`);
      prev = s.ms;
    }
    if (r.notes?.length) md.push('', ...r.notes.map((x) => `- ${x}`));
    if (r.error) md.push('', '```', r.error, '```');
    md.push('');
  }
  fs.writeFileSync(path.join(OUT, 'summary.md'), md.join('\n'));
  page?.close();
  for (const s of frameSessions.values()) s.close();
}

module.exports = { run };
