'use strict';
/**
 * The review window (bw-uhav): one warm VS Code on an isolated, seeded temp workspace that an outside process drives
 * over a named pipe (commands, theme) and reads over CDP (pixels, accessibility tree, console). The engine bw-hfum's
 * MCP server calls.
 *
 *   const w = await openWindow();
 *   await w.setTheme('light');              // dark | light | hc
 *   await w.open('gates');                  // a screen name below, or any command id
 *   const { png, window, snapshot } = await w.capture({ target: 'webview', selector: 'h1' });
 *   w.console(mark)                         // messages since a mark (w.mark())
 *   await w.close();                        // closes the window, removes the workspace, home and profile
 *
 * Needs `npm run compile:tests` first (it loads out/test/demo/cdp.js and runs out/test/demo/uiReviewAgent.js).
 * Isolation: a workspace or home that is not under this run's own temp root is refused (assertIsolated).
 */
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createDemoRun, ensureVSCode } = require('../demo-workspace.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { resolveVscodeTestCache } = require('../vscode-test-cache.js');
const { assertBuilt, assertCacheUsable, explainDownloadError } = require('./preflight.js');
const { planTiles } = require('./tiles.js');

const ROOT = path.resolve(__dirname, '..', '..');

const THEMES = { dark: 'Default Dark Modern', light: 'Default Light Modern', hc: 'Default High Contrast' };
const THEME_CLASS = { dark: /vscode-dark/, light: /vscode-light/, hc: /vscode-high-contrast(?!-light)/ };
// A screen name is shorthand for the command that shows it; anything else is taken as a command id.
const SCREENS = { gates: 'beadweaver.showGates', sidebar: 'workbench.view.extension.beadweaver', 'bead-runs': 'beadweaver.openBead', 'bead-page': 'beadweaver.openBead','merge-form': 'beadweaver.mergeReviewBead' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '');
const eq = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const inside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/** Throws unless `workspace` and `home` are both strictly inside `tmpRoot` (default os.tmpdir()) and not a protected place. */
function assertIsolated({ workspace, home }, { tmpRoot = os.tmpdir() } = {}) {
  const ws = norm(workspace);
  const hm = norm(home);
  const root = norm(tmpRoot);
  const protectedPlaces = [
    [ROOT, 'the repo root'],
    [path.join(os.homedir(), 'source', 'bw-demo'), '~/source/bw-demo'],
  ];
  for (const [label, p] of [['workspace', ws], ['BEADWEAVER_HOME', hm]]) {
    for (const [place, name] of protectedPlaces) {
      if (eq(p, norm(place)) || inside(p, norm(place))) throw new Error(`refusing ${label} ${p}: it is ${name}`);
    }
    if (/(^|[\\/])bw-snapshot([\\/]|$)/i.test(p)) throw new Error(`refusing ${label} ${p}: it is a bw-snapshot folder`);
    if (/beadweaver\.beads|(^|[\\/])\.beads([\\/]|$)/i.test(p)) throw new Error(`refusing ${label} ${p}: it is the live .beads store`);
  }
  if (!inside(ws, root)) throw new Error(`refusing workspace ${ws}: not under the run's temp root ${root}`);
  if (!inside(hm, root) || !path.basename(hm).startsWith('bw-')) throw new Error(`refusing BEADWEAVER_HOME ${hm}: not a scratch dir under ${root}`);
}

// Keys `act` can press. A trusted CDP key event needs the key's `code` and Windows virtual key code for the browser to
// run its default action (Tab moves focus, ArrowDown changes a select); `text` is set for keys that type a character.
const KEYS = {
  Tab: { code: 'Tab', vk: 9 },
  Enter: { code: 'Enter', vk: 13, text: '\r' },
  Escape: { code: 'Escape', vk: 27 },
  ' ': { code: 'Space', vk: 32, text: ' ' },
  Space: { code: 'Space', vk: 32, text: ' ', key: ' ' },
  Backspace: { code: 'Backspace', vk: 8 },
  Delete: { code: 'Delete', vk: 46 },
  ArrowLeft: { code: 'ArrowLeft', vk: 37 },
  ArrowUp: { code: 'ArrowUp', vk: 38 },
  ArrowRight: { code: 'ArrowRight', vk: 39 },
  ArrowDown: { code: 'ArrowDown', vk: 40 },
  Home: { code: 'Home', vk: 36 },
  End: { code: 'End', vk: 35 },
  PageUp: { code: 'PageUp', vk: 33 },
  PageDown: { code: 'PageDown', vk: 34 },
};
const MODIFIERS = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Shift: 8 };

/**
 * The Input.dispatchKeyEvent params for pressing `name` ("Tab", "ArrowDown", "Shift+Tab", a single character): down then
 * up. Events from Input.* are trusted, unlike a KeyboardEvent a page script makes, so the browser acts on them.
 */
function keyEvents(name) {
  const full = String(name);
  const plus = full.endsWith('+'); // "+" and "Shift++" press "+"
  const parts = (plus ? full.slice(0, -1) : full).split('+');
  const base = plus ? '+' : parts.pop();
  const mods = plus ? parts.filter(Boolean) : parts;
  let modifiers = 0;
  for (const m of mods) {
    if (!(m in MODIFIERS)) throw new Error(`unknown modifier "${m}" in key "${name}"; valid modifiers: ${Object.keys(MODIFIERS).join(', ')}`);
    modifiers |= MODIFIERS[m];
  }
  let def = KEYS[base];
  let key = def?.key ?? base;
  if (!def && base.length === 1) {
    const upper = base.toUpperCase();
    def = { code: /[a-z]/i.test(base) ? `Key${upper}` : /\d/.test(base) ? `Digit${base}` : '', vk: upper.charCodeAt(0), text: base };
  }
  if (!def) throw new Error(`unknown key "${name}"; valid keys: ${Object.keys(KEYS).join(', ')}, or one character; Shift+, Alt+, Control+ or Meta+ may precede`);
  const common = { key, code: def.code, windowsVirtualKeyCode: def.vk, nativeVirtualKeyCode: def.vk, modifiers };
  // Without `text`, "keyDown" would not run a default action for keys such as Tab; rawKeyDown is the form for those.
  const down = def.text !== undefined && !(modifiers & ~MODIFIERS.Shift)
    ? { type: 'keyDown', ...common, text: def.text, unmodifiedText: def.text }
    : { type: 'rawKeyDown', ...common };
  return [down, { type: 'keyUp', ...common }];
}

const pipeName = (runId, platform = process.platform) =>
  platform === 'win32' ? `\\\\.\\pipe\\bw-ui-review-${runId}` : path.join(os.tmpdir(), `bw-ui-review-${runId}.sock`);

/** PIDs whose command line mentions `marker` (the run's profile dir): every process VS Code started for the run. */
function processesFor(marker) {
  try {
    if (process.platform === 'win32') {
      const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:BW_MARKER) } | ForEach-Object { $_.ProcessId }`;
      const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', env: { ...process.env, BW_MARKER: marker } });
      return out.split(/\s+/).filter(Boolean).map(Number);
    }
    return execFileSync('pgrep', ['-f', marker], { encoding: 'utf8' }).split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return []; // pgrep exits 1 when nothing matches
  }
}

function killAll(pids) {
  for (const pid of pids) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' });
      else process.kill(pid, 'SIGKILL');
    } catch { /* already gone */ }
  }
}

async function connectPipe(pipe, exited, waitMs = 120000) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (exited.done) throw new Error(`VS Code exited before the review pipe came up${exited.error ? `: ${exited.error.message}` : ''}`);
    try {
      return await new Promise((resolve, reject) => {
        const s = net.connect(pipe);
        s.once('connect', () => resolve(s));
        s.once('error', reject);
      });
    } catch {
      if (Date.now() > deadline) throw new Error(`the review pipe ${pipe} never came up`);
      await sleep(300);
    }
  }
}

/** Prunes a CDP accessibility tree to one line per meaningful node: `role "name" = value`, indented by depth. */
function renderAx(nodes) {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const skip = new Set(['none', 'generic', 'InlineTextBox', 'LineBreak', 'RootWebArea', 'StaticText']);
  const lines = [];
  const walk = (n, depth) => {
    const role = n.role?.value;
    const name = n.name?.value;
    const keep = !n.ignored && role && !skip.has(role) && (name || n.value?.value || !['paragraph', 'group', 'section'].includes(role));
    const focused = (n.properties ?? []).some((p) => p.name === 'focused' && p.value?.value === true);
    if (keep) lines.push(`${'  '.repeat(depth)}${role}${name ? ` "${String(name).slice(0, 120)}"` : ''}${n.value?.value ? ` = ${String(n.value.value).slice(0, 80)}` : ''}${focused ? ' [focused]' : ''}`);
    for (const id of n.childIds ?? []) if (byId.has(id)) walk(byId.get(id), keep ? depth + 1 : depth);
  };
  if (nodes.length) walk(nodes[0], 0);
  return lines.join('\n');
}

/**
 * The "# focus" line of a snapshot (bw-qenn). `info` is what the page reports about document.activeElement:
 * { inWebview, tag, role, name } or { inWebview: false, where } when focus is outside the captured document.
 */
function describeFocus(info) {
  if (!info || info.error) return `unknown (${info?.error ?? 'no report'})`;
  const name = info.name ? ` "${String(info.name).slice(0, 120)}"` : '';
  const el = !info.tag || info.tag === 'body' ? 'no element (the document body)' : `${info.role || info.tag}${name} <${info.tag}>`;
  if (!info.inWebview) return `outside the webview (${info.where}); the webview's own active element is ${el}`;
  return !info.tag || info.tag === 'body' ? `inside the webview, on ${el}` : el;
}

/** Page-side script: reports the focused element of the captured document (inside the webview iframe, when it has focus). */
const FOCUS_PROBE = (doc, isWebview) => `(() => {
  const d = ${doc};
  const outer = document;
  const name = (e) => (e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.innerText || e.value || e.getAttribute('title') || '').trim().replace(/\\s+/g, ' ');
  const implicit = (e) => e.getAttribute('role') || ({ BUTTON: 'button', A: 'link', SELECT: 'combobox', TEXTAREA: 'textbox', SUMMARY: 'button' })[e.tagName] || (e.tagName === 'INPUT' ? ({ checkbox: 'checkbox', radio: 'radio', number: 'spinbutton' })[e.type] || 'textbox' : '');
  const inWebview = d.hasFocus();
  const where = ${isWebview ? "'focus is in the workbench, not the webview'" : "'the window does not have focus'"};
  const e = d.activeElement;
  if (!e) return { inWebview, where, tag: 'body' };
  return { inWebview, where, tag: e.tagName.toLowerCase(), role: implicit(e), name: name(e) };
})()`;

/**
 * `workspace` opens that folder, left in place, in place of a fresh seeded one; it must pass assertIsolated.
 * `launchArgs` are added to VS Code's command line. `extensionRoot` is the folder of the extension the window runs, built
 * already; the harness that drives it is always this repo's.
 */
async function openWindow({ log = () => {}, workspace, launchArgs = [], extensionRoot = ROOT } = {}) {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  assertBuilt(ROOT); // a bare "Cannot find module '…/cdp.js'" says nothing about what to run (bw-bknu)
  const cachePath = resolveVscodeTestCache({ repoRoot: ROOT });
  assertCacheUsable(cachePath);
  const { Cdp } = require(path.join(ROOT, 'out', 'test', 'demo', 'cdp.js'));
  const started = Date.now();
  const stage = (what) => log(`[${((Date.now() - started) / 1000).toFixed(1)} s] ${what}`);
  stage('building the isolated workspace');
  const run = await createDemoRun({ demo: workspace, label: 'ui-review' });
  stage(`workspace ready, debug port ${run.port}`);
  // The run's own scratch folder, unique also when the workspace was given.
  const runId = path.basename(path.dirname(run.profile));
  const home = tempWorkspace('bw-ui-review-home-');
  const teardown = () => {
    killAll(processesFor(run.profile));
    run.cleanup();
    removeTempWorkspace(home);
  };
  let sock;
  let cdp;
  try {
    assertIsolated({ workspace: run.demo, home });
    fs.mkdirSync(path.join(run.profile, 'User'), { recursive: true });
    fs.writeFileSync(
      path.join(run.profile, 'User', 'settings.json'),
      JSON.stringify({ 'workbench.colorTheme': THEMES.dark, 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'window.zoomLevel': 0 }, null, 2),
    );
    const pipe = pipeName(runId);
    stage('launching VS Code');
    const exited = { done: false, error: undefined };
    const { runTests } = require('@vscode/test-electron');
    const finished = runTests({
      vscodeExecutablePath: await ensureVSCode().catch((e) => { throw explainDownloadError(e, cachePath); }),
      extensionDevelopmentPath: extensionRoot,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      // test-electron otherwise adds --extensions-dir=<cwd>/.vscode-test/extensions (runTest.ts, bw-yjqx): the cwd is
      // wherever Claude Desktop started the server, so keep the extensions in this run's own folder.
      launchArgs: [run.demo, '--user-data-dir', run.profile, `--extensions-dir=${path.join(path.dirname(run.profile), 'extensions')}`, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust', ...launchArgs],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'uiReviewAgent.js',
        // index.ts would refuse to start over any toast; this VS Code raises its own ("agentHostManagement timed out")
        // at startup, not ours. The window clears notifications before each capture instead (capture()).
        BW_DEMO_STARTUP_TOAST_OK: '1',
        BW_DEMO_PATH: run.demo,
        BW_DEMO_DEBUG_PORT: String(run.port),
        BW_DEMO_STORAGE: run.profile,
        BW_UI_REVIEW_PIPE: pipe,
        BEADWEAVER_HOME: home,
      },
    }).then(
      () => { exited.done = true; },
      (e) => { exited.done = true; exited.error = e; },
    );
    sock = await connectPipe(pipe, exited);
    stage('pipe connected');

    // ---- the pipe: one JSON line out, one back, matched by id
    let nextId = 1;
    const waiting = new Map();
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        const w = waiting.get(m.id);
        waiting.delete(m.id);
        if (w) m.ok ? w.resolve(m.result) : w.reject(new Error(m.error));
      }
    });
    sock.on('error', () => undefined);
    const send = (cmd, args = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => reject(new Error(`${cmd} got no answer in 45 s`)), 45000);
        waiting.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
        sock.write(JSON.stringify({ id, cmd, args }) + '\n');
      });
    await send('ping');
    stage('agent answered ping');

    // ---- the console: Runtime and Log enabled on every target as soon as it appears
    const messages = [];
    cdp = new Cdp(run.port, async (s) => {
      const label = s.target.type === 'page' ? 'workbench' : 'webview';
      const push = (level, text) => messages.push({ at: Date.now(), target: label, level, text });
      s.on('Runtime.consoleAPICalled', (p) => push(p.type, (p.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')));
      s.on('Runtime.exceptionThrown', (p) => push('exception', p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? ''));
      s.on('Log.entryAdded', (p) => push(p.entry.level, p.entry.text));
      // A webview target that is still booting can leave these unanswered; 4 s is enough for a live one.
      await Promise.all([s.call('Runtime.enable', {}, 4000), s.call('Log.enable', {}, 4000)].map((p) => p.catch(() => undefined)));
      stage(`console enabled on ${label} ${s.target.url.slice(0, 60)}`);
    }, (t, e) => stage(`target ${t.type} ${t.url.slice(0, 60)} skipped: ${e.message}`));
    stage('looking for the workbench target');
    await cdp.workbench();
    stage('workbench attached');
    const poll = setInterval(() => cdp.refresh().catch(() => undefined), 500);
    poll.unref();

    // ---- helpers over CDP
    const webviewHolding = async (needle) => {
      for (const s of await cdp.webviews()) {
        try {
          const has = await s.evaluate(`(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; return !!(d && d.body && d.body.innerText.trim().length > 0 && ${needle ? `d.body.innerText.includes(${JSON.stringify(needle)})` : 'true'}); })()`);
          if (has) return s;
        } catch { /* a frame that went away */ }
      }
      return undefined;
    };
    const waitFor = async (fn, what, ms = 15000, seen = () => '') => {
      const end = Date.now() + ms;
      for (;;) {
        const v = await fn();
        if (v) return v;
        if (Date.now() > end) throw new Error(`timed out waiting for ${what}${seen() ? ` (last saw: ${seen()})` : ''}`);
        await sleep(150);
      }
    };

    // The largest visible webview element, in the workbench page's coordinates: the panel on screen.
    const webviewRect = (wb) => wb.evaluate(`(() => { const v = [...document.querySelectorAll('iframe.webview')].map((f) => f.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return v ? { x: v.x, y: v.y, width: v.width, height: v.height } : null; })()`);

    const api = {
      run,
      home,
      port: run.port,
      startMs: Date.now() - started,
      THEMES,

      async setTheme(which) {
        if (!THEMES[which]) throw new Error(`unknown theme ${which}; expected ${Object.keys(THEMES).join(' | ')}`);
        await send('setTheme', { name: THEMES[which] });
        const wb = await cdp.workbench();
        let last = '';
        await waitFor(
          async () => {
            // VS Code 1.146 puts no theme class on html/body/.monaco-workbench, so read the editor background the
            // theme sets: black is hc, other dark is dark, light is light.
            last = await wb.evaluate(`(() => {
              const v = getComputedStyle(document.documentElement).getPropertyValue('--vscode-editor-background').trim()
                || getComputedStyle(document.querySelector('.monaco-workbench') ?? document.body).getPropertyValue('--vscode-editor-background').trim();
              const c = document.createElement('span'); c.style.color = v || 'transparent'; document.body.appendChild(c);
              const m = getComputedStyle(c).color.match(/[\\d.]+/g) ?? []; c.remove();
              const [r, g, b] = m.map(Number);
              if (!v) return 'no --vscode-editor-background yet';
              const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
              return (r + g + b === 0 ? 'hc' : lum < 0.5 ? 'dark' : 'light') + ' (' + v + ')';
            })()`);
            return last.startsWith(`${which} `);
          },
          `the workbench to take the ${which} theme`,
          15000,
          () => last,
        );
        // An open webview follows a moment later: wait for its body class too.
        for (const s of await cdp.webviews()) {
          await waitFor(async () => THEME_CLASS[which].test(await s.evaluate(`(() => { const f = document.querySelector('iframe#active-frame'); return (f ? f.contentDocument : document).body.className; })()`).catch(() => '')), `a webview to take the ${which} theme`, 5000).catch(() => undefined);
        }
      },

      /** Shows a screen (`gates`, `sidebar`) or runs any command id, and waits for a webview with content when `expect` is given. */
      async open(screen, { expect, args } = {}) {
        const command = SCREENS[screen] ?? screen;
        await send('executeCommand', { command, ...(args ? { args } : {}) });
        if (screen === 'gates' || expect) await waitFor(() => webviewHolding(expect ?? 'Gates'), `the ${screen} webview to render`);
      },

      /** Runs a fixture in this process against the isolated paths: `fn({ workspace, home, run })`. */
      async loadFixture(fn) {
        assertIsolated({ workspace: run.demo, home });
        return fn({ workspace: run.demo, home, run });
      },

      /** A step: { command, args } | { key: name, target? } (trusted CDP input) | { click: selector, target? } | { eval: expression, target? } | { wait: ms }. */
      async act(step) {
        if (step.command) return send('executeCommand', { command: step.command, args: step.args });
        if (step.wait) return sleep(step.wait);
        const s = step.target === 'workbench' ? await cdp.workbench() : await waitFor(() => webviewHolding(), 'a webview');
        const doc = step.target === 'workbench' ? 'document' : `(document.querySelector('iframe#active-frame')?.contentDocument ?? document)`;
        if (step.key) {
          // Focus the frame that holds the page first (the webview's inner iframe, or the workbench window itself),
          // then send trusted key events to whatever element is focused inside it.
          await s.evaluate(`(() => { const f = document.querySelector('iframe#active-frame'); if (${JSON.stringify(step.target !== 'workbench')} && f) { f.contentWindow.focus(); } return true; })()`);
          await s.call('Page.bringToFront').catch(() => undefined);
          for (const ev of keyEvents(step.key)) await s.call('Input.dispatchKeyEvent', ev);
          return `pressed ${step.key}`;
        }
        if (step.click) return s.evaluate(`(() => { const e = ${doc}.querySelector(${JSON.stringify(step.click)}); if (!e) throw new Error('no element ' + ${JSON.stringify(step.click)}); e.click(); return true; })()`);
        if (step.eval) return s.evaluate(`(() => { const document_ = ${doc}; return (${step.eval}); })()`);
        throw new Error(`unknown act step ${JSON.stringify(step)}`);
      },

      /**
       * Marks the webview document that is showing now, so `settle` can tell a new document from the old one. Call it
       * before a step. Returns the tag (a string), or '' when no webview holds content.
       */
      async tag() {
        const tag = `t${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const s = await webviewHolding();
        if (!s) return '';
        const ok = await s.evaluate(`(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; if (!d) return false; d.__bwTag = ${JSON.stringify(tag)}; if (!d.__bwQuiet) { d.__bwLast = Date.now(); new MutationObserver(() => { d.__bwLast = Date.now(); }).observe(d, { subtree: true, childList: true, attributes: true, characterData: true }); d.__bwQuiet = true; } return true; })()`).catch(() => false);
        return ok ? tag : '';
      },

      /**
       * Waits for the webview to settle after a step: a document other than the one `tag` marked (or, when the step
       * navigates nothing, `graceMs` passing without one), then `quietMs` with no DOM change in it. Never throws;
       * { navigated, quiet, timedOut, waitedMs } says what happened, and timedOut is true when `timeoutMs` ran out first.
       */
      async settle(tag, { graceMs = 1200, quietMs = 250, timeoutMs = 10000 } = {}) {
        const t0 = Date.now();
        let navigated = false;
        let quiet = false;
        while (Date.now() - t0 < timeoutMs) {
          const s = await webviewHolding();
          let st = null;
          if (s) {
            st = await s.evaluate(`(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; if (!d || !d.body) return null; if (!d.__bwQuiet) { d.__bwLast = Date.now(); new MutationObserver(() => { d.__bwLast = Date.now(); }).observe(d, { subtree: true, childList: true, attributes: true, characterData: true }); d.__bwQuiet = true; } return { same: d.__bwTag === ${JSON.stringify(tag)}, since: Date.now() - d.__bwLast, ready: d.readyState === 'complete' }; })()`).catch(() => null);
          }
          if (st) {
            if (tag && !st.same) navigated = true;
            const decided = navigated || Date.now() - t0 >= graceMs;
            if (decided && st.ready && st.since >= quietMs) { quiet = true; break; }
          }
          await sleep(60);
        }
        return { navigated, quiet, timedOut: !quiet, waitedMs: Date.now() - t0 };
      },

      /** { target: 'webview' | 'workbench', selector? } -> { png (element crop, device scale 2), window (small full shot), snapshot }. */
      async capture({ target = 'webview', selector, fullPage = false } = {}) {
        await send('executeCommand', { command: 'notifications.clearAll' });
        const wb = await cdp.workbench();
        const s = target === 'workbench' ? wb : await waitFor(() => webviewHolding(), 'a webview to capture');
        const doc = target === 'workbench' ? 'document' : `(document.querySelector('iframe#active-frame')?.contentDocument ?? document)`;
        // The element's rect in the workbench page: its own rect, plus (in a webview) the frame's offset inside the
        // webview and the webview element's offset inside the workbench.
        let rect;
        if (target === 'workbench') {
          rect = await wb.evaluate(`(() => { const e = ${selector ? `document.querySelector(${JSON.stringify(selector)})` : 'document.documentElement'}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
        } else {
          const inner = await s.evaluate(`(() => { const d = ${doc}; const e = ${selector ? `d.querySelector(${JSON.stringify(selector)})` : 'd.body'}; if (!e) return null; const r = e.getBoundingClientRect(); const f = document.querySelector('iframe#active-frame'); const o = f ? f.getBoundingClientRect() : { x: 0, y: 0 }; return { x: r.x + o.x, y: r.y + o.y, width: r.width, height: r.height }; })()`);
          const host = await wb.evaluate(`(() => { const v = [...document.querySelectorAll('iframe.webview')].map((f) => f.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return v ? { x: v.x, y: v.y } : null; })()`);
          if (inner && host) rect = { x: inner.x + host.x, y: inner.y + host.y, width: inner.width, height: inner.height };
        }
        if (!rect) throw new Error(`no element ${selector ?? target} to capture`);
        const view = await wb.evaluate('({ w: innerWidth, h: innerHeight })');
        const clip = {
          x: Math.max(0, rect.x), y: Math.max(0, rect.y),
          width: Math.max(1, Math.min(rect.width, view.w - Math.max(0, rect.x))), height: Math.max(1, Math.min(rect.height, view.h - Math.max(0, rect.y))),
        };
        const shot = async (c, scale) => Buffer.from((await wb.call('Page.captureScreenshot', { format: 'png', clip: { ...c, scale } })).data, 'base64');
        const png = await shot(clip, 2);
        let tiles;
        let scrollHeight;
        if (fullPage && target !== 'workbench') {
          // Scroll the webview a viewport at a time and shoot the frame's visible area each time (tiles.js plans it).
          const m = await s.evaluate(`(() => { const d = ${doc}; const e = d.scrollingElement || d.documentElement; return { h: e.scrollHeight, v: e.clientHeight, y: e.scrollTop }; })()`);
          const frame = await wb.evaluate(`(() => { const v = [...document.querySelectorAll('iframe.webview')].map((f) => f.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return v ? { x: v.x, y: v.y, width: v.width } : null; })()`);
          if (frame) {
            scrollHeight = m.h;
            tiles = [];
            for (const t of planTiles(m.h, m.v)) {
              const top = await s.evaluate(`(() => { const d = ${doc}; const e = d.scrollingElement || d.documentElement; e.scrollTop = ${t.top}; return e.scrollTop; })()`);
              await sleep(150);
              const c = { x: Math.max(0, frame.x), y: Math.max(0, frame.y), width: Math.max(1, Math.min(frame.width, view.w - Math.max(0, frame.x))), height: Math.max(1, Math.min(t.height, view.h - Math.max(0, frame.y))) };
              tiles.push({ png: await shot(c, 1), top: Math.round(top), height: t.height });
            }
            await s.evaluate(`(() => { const d = ${doc}; (d.scrollingElement || d.documentElement).scrollTop = ${m.y}; })()`);
          }
        }
        const win = await shot({ x: 0, y: 0, width: view.w, height: view.h }, 0.5);

        // The frame id is read fresh on each try: a panel that re-renders replaces its iframe document, and the id read
        // a moment before can be gone by the getFullAXTree call ("Frame with the given frameId is not found").
        let tree = '';
        let ax = s;
        for (let attempt = 1; attempt <= 4; attempt++) {
          try {
            await ax.call('Accessibility.enable');
            const frames = await ax.call('Page.getFrameTree');
            const child = frames.frameTree.childFrames?.[0]?.frame.id;
            tree = renderAx((await ax.call('Accessibility.getFullAXTree', target !== 'workbench' && child ? { frameId: child } : {})).nodes);
            break;
          } catch (e) {
            tree = `(accessibility tree unavailable: ${e.message})`;
            await sleep(200);
            if (target !== 'workbench') ax = (await webviewHolding()) ?? ax;
          }
        }
        const text = await s.evaluate(`(${doc}.body.innerText || '').slice(0, 20000)`);
        let focus;
        try {
          focus = describeFocus(await s.evaluate(FOCUS_PROBE(doc, target !== 'workbench')));
        } catch (e) {
          focus = describeFocus({ error: e.message });
        }
        return { png, window: win, tiles, scrollHeight, snapshot: `# focus\n${focus}\n\n# accessibility tree\n${tree}\n\n# visible text\n${text}\n` };
      },

      clearNotifications: () => send('executeCommand', { command: 'notifications.clearAll' }),

      /** { panel: its rect (undefined when no webview is visible), window: the workbench's size }. */
      async measure() {
        const wb = await cdp.workbench();
        return { panel: (await webviewRect(wb)) ?? undefined, window: await wb.evaluate('({ width: innerWidth, height: innerHeight })') };
      },

      /** A PNG of `rect` of the workbench page, one image pixel per CSS pixel at device scale 1. */
      async frame(rect) {
        const wb = await cdp.workbench();
        return Buffer.from((await wb.call('Page.captureScreenshot', { format: 'png', clip: { ...rect, scale: 1 } })).data, 'base64');
      },

      mark: () => messages.length,
      /** Console messages (workbench and webviews) since `sinceMark` (a value from mark()). */
      console: (sinceMark = 0) => messages.slice(sinceMark),

      async close() {
        clearInterval(poll);
        cdp.close();
        sock.end();
        await Promise.race([finished, sleep(20000)]);
        teardown();
      },
    };
    // Process exit (including an uncaught exception) closes the window and removes everything, synchronously.
    process.on('exit', teardown);
    return api;
  } catch (e) {
    try { cdp?.close(); sock?.destroy(); } catch { /* best effort */ }
    teardown();
    throw e;
  }
}

module.exports = { openWindow, assertIsolated, keyEvents, pipeName, processesFor, THEMES, renderAx, describeFocus, FOCUS_PROBE };
