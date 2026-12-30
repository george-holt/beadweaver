#!/usr/bin/env node
'use strict';
/**
 * The UI-review MCP server (bw-hfum): what Claude Desktop starts so Claude can look at a Beadweaver screen on a seeded
 * state and theme. A stdio MCP server, JSON-RPC 2.0 over newline-delimited JSON (initialize, ping, tools/list,
 * tools/call), built like scripts/dispatch/permission-server.js and with no dependencies of its own.
 *
 * It starts the review window (scripts/ui-review/window.js, bw-uhav) on the first tool call that needs it, keeps it
 * warm, and closes it (VS Code, workspace, home and profile) when stdin closes, which is what happens when Claude
 * Desktop quits. The window runs the extension built in the checkout this file is in: `npm run compile` and
 * `npm run compile:tests` there first. Spec: docs/design/ui-review.md.
 *
 * Adding a screen is one entry in SCREENS below; adding a fixture is one entry in scripts/ui-review/fixtures/gates.js.
 */
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');
const { assertBuilt, describeCheckout, buildStamp, describeBuild, staleBuildWarning } =require('./preflight.js');

const ROOT = path.resolve(__dirname, '..', '..');
const THEME_NAMES = ['dark', 'light', 'hc'];
const ACTIONS = ['click', 'hover', 'type', 'select', 'key', 'command', 'scroll'];
// Commands that restart the extension host. The review pipe's server lives in that host and window.js never
// reconnects (bw-bskj), so these would hang every later call until the server restarts. Lower case.
const RELOAD_COMMANDS = [
  'workbench.action.reloadwindow',
  'workbench.action.reloadwindowwithextensionsdisabled',
  'workbench.action.restartextensionhost',
];

/**
 * The screen registry. `open` is the window's name for the screen (window.js SCREENS); `command` and `viewType` say
 * what shows it; `target` is where `act` looks for elements ('webview' | 'workbench'); `captureSelector` crops the
 * main image (none: the whole target); `spec` is the page the screen is specified in.
 */
const SCREENS = {
  gates: {
    open: 'gates',
    command: 'beadweaver.showGates',
    viewType: 'beadweaver.gates',
    target: 'webview',
    captureSelector: undefined,
    spec: 'docs/design/gates.md',
    defaultFixture: 'defaults',
    about: 'The Gates page: where a bead is checked on its way to main, which layer set each entry, what is locked.',
  },
  // bw-vezu: the bead panel, at its Runs list. The fixture (fixtures/beadRuns.js) names the bead to open (`openArgs`).
  'bead-runs': {
    open: 'bead-runs',
    command: 'beadweaver.openBead',
    viewType: 'beadweaver.bead',
    target: 'webview',
    captureSelector: undefined,
    spec: 'docs/design/checks.md',
    defaultFixture: 'bead-runs',
    expect: 'Runs',
    about: 'The bead panel, with every run Beadweaver started for the bead in one list: Merge gate and After merge, each with its steps, log and the AI review\'s findings.',
  },
  // bw-sjkr: the whole bead page. Each fixture (fixtures/beadPage.js) names the bead to open (`openArgs`).
  'bead-page': {
    open: 'bead-page',
    command: 'beadweaver.openBead',
    viewType: 'beadweaver.bead',
    target: 'webview',
    captureSelector: undefined,
    spec: 'docs/design/bd-ui.md',
    defaultFixture: 'bead-page-not-started',
    expect: 'Description',
    about: 'The bead page: a bead card, the result when there is one, what is asked, relations and the record.',
  },
  // bw-xyyk: the Merge form (the decision screen of a Ready to merge bead), at its Checks section.
  'merge-form': {
    open: 'merge-form',
    command: 'beadweaver.mergeReviewBead',
    viewType: 'beadweaver.decision',
    target: 'webview',
    captureSelector: undefined,
    spec: 'docs/design/checks.md',
    defaultFixture: 'merge-form-failed-recheck',
    expect: 'Checks',
    about: 'The Merge form of a Ready to merge bead: one decision block (summary, verdict lines, what needs attention, buttons), then the For review group (Acceptance criteria, Handoff, Checks with its verdict line and one card per attempt) and the Supporting detail group (Files changed, Run details).',
  },
};

const REVIEW_GUIDE =
  'A good review looks at: the state words match docs/design/conventions.md (a bead is a "bead", never "issue"; whoever uses Beadweaver is "the user", an AI is "the agent" and the product is "Beadweaver"; no screen text uses a pronoun for these parties or a generic noun for them, with no exemption for a screen only the user reads); ' +
  'the page agrees with the screen\'s spec page and the fixture\'s story; text wraps or truncates without horizontal scroll or overlap; ' +
  'contrast and focus are legible in dark, light and hc; nothing is clipped, empty or an error. ' +
  'Judge against the vscode-ux-design guidance (native look, theme tokens, keyboard reachability) and docs/design/conventions.md.';

const FOLD_GUIDE =
  'The plain image shows only the top of the page: anything below the fold (later stages, a padlock, wrapped long names) is not in it. ' +
  'To reach it, pass full_page: true (the whole scroll height as ordered tiles, top to bottom) or, in act, use the scroll action on a selector or visible text and read the image taken after it. ';
const FULL_PAGE_PROP = { type: 'boolean', description: 'Return the whole page, not just the top: ordered tiles covering the webview\'s full scroll height.' };

const TOOLS = [
  {
    name: 'list_screens',
    description: `List the screens that can be shown, with the VS Code command and view type behind each and its spec page. ${REVIEW_GUIDE}`,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_fixtures',
    description: 'List the named states a screen can be put in, each with its story: what the reviewer should see on the page and why. Read the story before judging a screenshot against it.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'show',
    description:
      'Put a screen into a fixture state and a theme, and return an image of it (the screen, cropped, at 2x), a smaller image of the whole VS Code window, the text snapshot (accessibility tree and visible text), the fixture\'s story and the screen\'s spec page path. ' +
      'The first call starts an isolated VS Code (about a minute); later calls reuse it. Nothing touches the user\'s repo, settings or bead store. ' +
      FOLD_GUIDE +
      REVIEW_GUIDE,
    inputSchema: {
      type: 'object',
      properties: {
        full_page: FULL_PAGE_PROP,
        screen: { type: 'string', description: `One of: ${Object.keys(SCREENS).join(', ')}.` },
        fixture: { type: 'string', description: 'A fixture name from list_fixtures. Default: the screen\'s default.' },
        theme: { type: 'string', enum: THEME_NAMES, description: 'dark (default), light, or hc (high contrast).' },
      },
      required: ['screen'],
    },
  },
  {
    name: 'act',
    description:
      'Do one thing on the shown screen, then return the new image and snapshot. action: click, hover, type (needs text of what to type and a selector or target_text of the field), select (needs text, the visible text of the option, and a selector or target_text of the drop-down; sets it and fires change, as choosing it would), ' +
      'key (needs key, e.g. "Tab", "Shift+Tab", "ArrowDown", "Enter"; a trusted key press sent to the focused element, so Tab moves focus and ArrowDown changes a focused drop-down) or command (a VS Code command id, optional args). ' +
      'Find the element by a CSS selector or by its visible text, inside the screen\'s target. Call show first. ' +
      'Check the state after the step as carefully as the first image: hover, focus, open pickers and changed text are part of the review. ' +
      'scroll (needs a selector or text) scrolls that element to the top of the page and returns the image after it. ' +
      FOLD_GUIDE,
    inputSchema: {
      type: 'object',
      properties: {
        full_page: FULL_PAGE_PROP,
        action: { type: 'string', enum: ACTIONS },
        selector: { type: 'string', description: 'CSS selector of the element.' },
        text: { type: 'string', description: 'Visible text of the element (click, hover), the text to type (type), or the visible text of the option to choose (select).' },
        target_text: { type: 'string', description: 'For type and select: visible text of the field when no selector is given (a label, placeholder or aria-label).' },
        key: { type: 'string', description: 'For key: a key name, e.g. Tab, Shift+Tab, Enter, Escape, ArrowDown, Space, or one character.' },
        command: { type: 'string', description: 'For command: a VS Code command id.' },
        args: { type: 'array', description: 'For command: its arguments.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'console',
    description: 'Console messages and errors from the workbench and the webviews since the last call of console. A review that sees a clean page and an error here is not finished.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'reset',
    description: 'Reload the current fixture from scratch (re-apply its settings, reopen the screen) and return the new image and snapshot. Use after act has changed the page.',
    inputSchema: { type: 'object', properties: { full_page: FULL_PAGE_PROP } },
  },
];

class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const invalid = (message) => new RpcError(-32602, message);
const oneOf = (what, got, valid) => invalid(`unknown ${what} "${got}"; valid ${what}s: ${valid.join(', ')}`);

/** Empties the settings layers a fixture may have written, so the next fixture starts from nothing. */
function defaultResetLayers({ workspace, home }) {
  fs.rmSync(path.join(home, 'settings.json'), { force: true });
  fs.rmSync(path.join(home, 'projects'), { recursive: true, force: true });
  try {
    execFileSync('git', ['update-ref', '-d', 'refs/beadweaver/main'], { cwd: workspace, stdio: 'ignore' });
  } catch { /* no team layer yet */ }
}

/**
 * The JS expression a step evaluates in the target document (window.js act's `eval`, where `document_` is the target's
 * document). Finds an element by CSS selector or by visible text (the smallest visible element containing it).
 */
function stepExpression(step) {
  const spec = JSON.stringify({ action: step.action, selector: step.selector ?? null, text: step.text ?? null, targetText: step.target_text ?? null, key: step.key ?? null });
  return `(() => {
    const s = ${spec};
    const d = document_;
    const visible = (e) => e.getClientRects().length > 0;
    const byText = (t) => {
      const w = t.trim().toLowerCase();
      const all = [...d.querySelectorAll('button, a, [role], summary, label, input, select, textarea, li, h1, h2, h3, h4, span, div, td, th')].filter(visible);
      const own = (e) => (e.innerText || e.value || e.placeholder || e.getAttribute('aria-label') || '').trim().toLowerCase();
      const hits = all.filter((e) => own(e).includes(w));
      hits.sort((a, b) => (own(a) === w ? 0 : 1) - (own(b) === w ? 0 : 1) || own(a).length - own(b).length);
      return hits[0] || null;
    };
    const find = (sel, text) => {
      const e = sel ? d.querySelector(sel) : text ? byText(text) : null;
      if (!e) throw new Error('no element for ' + (sel ? 'selector ' + sel : 'text "' + text + '"'));
      return e;
    };
    const fire = (e, type, C = MouseEvent) => e.dispatchEvent(new C(type, { bubbles: true, cancelable: true, view: d.defaultView }));
    if (s.action === 'click') { const e = find(s.selector, s.text); e.scrollIntoView && e.scrollIntoView({ block: 'center' }); e.click(); return 'clicked ' + e.tagName.toLowerCase(); }
    if (s.action === 'scroll') { const e = find(s.selector, s.text); e.scrollIntoView({ block: 'start' }); return 'scrolled to ' + e.tagName.toLowerCase(); }
    if (s.action === 'hover') { const e = find(s.selector, s.text); ['mouseover', 'mouseenter', 'mousemove'].forEach((t) => fire(e, t)); return 'hovered ' + e.tagName.toLowerCase(); }
    if (s.action === 'type') {
      const e = find(s.selector, s.targetText);
      e.focus();
      if ('value' in e) {
        const proto = Object.getPrototypeOf(e);
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, s.text);
        fire(e, 'input', Event); fire(e, 'change', Event);
      } else { d.execCommand('insertText', false, s.text); }
      return 'typed into ' + e.tagName.toLowerCase();
    }
    if (s.action === 'select') {
      // A drop-down is chosen by the option's visible text. Setting the value and firing input and change is what the
      // page listens for; the native popup cannot be driven from a script, and does not need to be.
      const labelled = (e) => [...(e.labels || [])].map((l) => l.innerText).concat(e.getAttribute('aria-label') || '', e.id || '', e.name || '').join(' ').toLowerCase();
      const e = s.selector ? d.querySelector(s.selector) : [...d.querySelectorAll('select')].filter(visible).find((x) => labelled(x).includes(s.targetText.trim().toLowerCase()));
      if (!e) throw new Error('no drop-down for ' + (s.selector ? 'selector ' + s.selector : 'text "' + s.targetText + '"'));
      if (e.tagName.toLowerCase() !== 'select') throw new Error('not a drop-down: ' + e.tagName.toLowerCase());
      const opts = [...e.options];
      const want = s.text.trim().toLowerCase();
      const label = (o) => (o.text || o.innerText || '').trim();
      const exact = opts.filter((o) => label(o).toLowerCase() === want);
      const some = opts.filter((o) => label(o).toLowerCase().includes(want));
      const hit = exact.length === 1 ? exact[0] : exact.length === 0 && some.length === 1 ? some[0] : null;
      if (!hit) throw new Error('no option "' + s.text + '" (or it is not unique); the options are: ' + opts.map((o) => '"' + label(o) + '"').join(', '));
      e.scrollIntoView && e.scrollIntoView({ block: 'center' });
      e.focus();
      e.value = hit.value;
      fire(e, 'input', Event); fire(e, 'change', Event);
      return 'selected ' + label(hit);
    }
    throw new Error('unknown action ' + s.action);
  })()`;
}

const text = (t) => ({ type: 'text', text: t });
const image = (buf) => ({ type: 'image', data: Buffer.from(buf).toString('base64'), mimeType: 'image/png' });

/**
 * @param {{ openWindow: Function, fixtures: { FIXTURES: object, applyFixture: Function }, resetLayers?: Function, screens?: object, log?: Function }} deps
 * `openWindow` and `fixtures` are injected so a test can run the whole protocol against a fake window.
 */
function createServer(deps) {
  const screens = deps.screens ?? SCREENS;
  const { FIXTURES, applyFixture } = deps.fixtures;
  const resetLayers = deps.resetLayers ?? defaultResetLayers;
  const log = deps.log ?? (() => {});
  let windowP;
  let w;
  const state = { screen: undefined, fixture: undefined, theme: undefined };
  let consoleMark = 0;
  let closed = false;
  let checkoutSaid = false;
  const checkout = deps.checkout ?? describeCheckout(ROOT);
  const stampNow = deps.buildStamp ?? (() => buildStamp(ROOT));
  let runningBuild;

  /** The build the window runs, and a warning when the output on disk is newer than it (bw-vddq). */
  function buildNotes() {
    if (!runningBuild) return [];
    const notes = [describeBuild(runningBuild)];
    const warn = staleBuildWarning(runningBuild, stampNow());
    if (warn) notes.push(warn);
    return notes;
  }

  async function win() {
    if (closed) throw new Error('the review window is closed');
    if (!windowP) {
      deps.preflight?.(); // throws naming the missing build and its command, before any window starts
      runningBuild = stampNow(); // the window loads the extension once, now (bw-vddq)
    }
    windowP ??= deps.openWindow({ log }).then((x) => { w = x; consoleMark = x.mark(); return x; }, (e) => { windowP = undefined; throw e; });
    return windowP;
  }

  const validate = (args) => {
    const screen = args.screen;
    if (!screens[screen]) throw oneOf('screen', screen, Object.keys(screens));
    const fixture = args.fixture ?? screens[screen].defaultFixture;
    if (!FIXTURES[fixture]) throw oneOf('fixture', fixture, Object.keys(FIXTURES));
    // A fixture that names its screen is for that screen only (the bead panel's); one that names none is the Gates page's.
    const forScreen = FIXTURES[fixture].screen;
    if (forScreen !== undefined && forScreen !== screen) {
      throw invalid(`fixture "${fixture}" is for the ${forScreen} screen, not ${screen}; fixtures for ${screen}: ${Object.entries(FIXTURES).filter(([, f]) => (f.screen ?? 'gates') === screen).map(([n]) => n).join(', ')}`);
    }
    const theme = args.theme ?? 'dark';
    if (!THEME_NAMES.includes(theme)) throw oneOf('theme', theme, THEME_NAMES);
    return { screen, fixture, theme };
  };

  /** What the reviewer gets back: crop, small window image, snapshot, story, spec page. */
  async function shot(heading, fullPage = false) {
    const sc = screens[state.screen];
    const cap = await w.capture({ target: sc.target, selector: sc.captureSelector, fullPage });
    const tiles = fullPage && cap.tiles ? cap.tiles : undefined;
    const tileNote = tiles
      ? `full page: ${tiles.length} tiles covering ${Math.min(...tiles.map((t) => t.top))}-${Math.max(...tiles.map((t) => t.top + t.height))}px of ${cap.scrollHeight}px, in order from the top: ${tiles.map((t) => `${t.top}px`).join(', ')}\n`
      : '';
    return [
      ...(tiles ? tiles.map((t) => image(t.png)) : [image(cap.png)]),
      image(cap.window),
      text(
        `${heading}\n${tileNote}screen: ${state.screen} (${sc.command}); fixture: ${state.fixture}; theme: ${state.theme}\n` +
          `story: ${FIXTURES[state.fixture].story}\nspec: ${sc.spec}\n\n${cap.snapshot}`,
      ),
    ];
  }

  async function present({ screen, fixture, theme }) {
    const window_ = await win();
    const sc = screens[screen];
    await window_.loadFixture(({ workspace, home }) => {
      resetLayers({ workspace, home });
      applyFixture(workspace, home, fixture);
    });
    if (state.theme !== theme) await window_.setTheme(theme);
    // A panel that is already open keeps what it drew: close it so the screen reads the fixture afresh.
    await window_.act({ command: 'workbench.action.closeAllEditors' });
    await window_.open(sc.open, { ...(sc.expect ? { expect: sc.expect } : {}), ...(FIXTURES[fixture].openArgs ? { args: FIXTURES[fixture].openArgs } : {}) });
    Object.assign(state, { screen, fixture, theme });
  }

  const tools = {
    async list_screens() {
      return { content: [text(`${checkout}\n\n${Object.entries(screens).map(([n, s]) => `${n}: ${s.about}\n  command ${s.command}, view type ${s.viewType}, spec ${s.spec}, default fixture ${s.defaultFixture}`).join('\n')}`)] };
    },
    async list_fixtures() {
      return { content: [text(Object.entries(FIXTURES).map(([n, f]) => `${n}\n  ${f.story}`).join('\n\n'))] };
    },
    async show(args) {
      const v = validate(args);
      await present(v);
      const content = await shot('shown', args.full_page === true);
      if (!checkoutSaid) {
        checkoutSaid = true;
        content.push(text(checkout));
      }
      content.push(text(buildNotes().join('\n')));
      return { content };
    },
    async act(args) {
      if (!ACTIONS.includes(args.action)) throw invalid(`unknown action "${args.action}"; valid actions: ${ACTIONS.join(', ')}`);
      if (!state.screen) throw invalid('nothing is shown yet: call show first');
      let step;
      if (args.action === 'command') {
        if (!args.command) throw invalid('command needs a command id');
        if (RELOAD_COMMANDS.includes(String(args.command).toLowerCase())) {
          throw invalid(`${args.command} is refused: it restarts the extension host, which closes the review pipe and leaves every later call timing out. Use reset to reload the current fixture instead`);
        }
        step = { command: args.command, args: args.args };
      } else if (args.action === 'key') {
        if (!args.key) throw invalid('key needs a key, e.g. Enter');
        // Not a page script: the window sends it as trusted CDP input (window.js act, keyEvents).
        step = { key: args.key, target: screens[state.screen].target };
      } else if (args.action === 'select') {
        if (args.text === undefined || !(args.selector || args.target_text)) throw invalid('select needs text (the option) and a selector or target_text (the drop-down)');
        step = { eval: stepExpression(args), target: screens[state.screen].target };
      } else if (args.action === 'type') {
        if (args.text === undefined || !(args.selector || args.target_text)) throw invalid('type needs text and a selector or target_text');
        step = { eval: stepExpression(args), target: screens[state.screen].target };
      } else {
        if (!args.selector && !args.text) throw invalid(`${args.action} needs a selector or text`);
        step = { eval: stepExpression(args), target: screens[state.screen].target };
      }
      const window_ = await win();
      let done;
      let settled;
      try {
        const tag = await window_.tag();
        done = await window_.act(step);
        // Wait for the webview to settle (a new document, then no DOM change) instead of a fixed pause (bw-pdqq).
        settled = await window_.settle(tag);
      } catch (e) {
        return { isError: true, content: [text(`step failed: ${e.message}`)] };
      }
      const note = settled.timedOut
        ? `warning: the webview had not settled after ${settled.waitedMs} ms; the capture below may show the screen from before the step`
        : `settled after ${settled.waitedMs} ms${settled.navigated ? ' (a new document loaded)' : ''}`;
      const content = await shot(`did ${args.action}${typeof done === 'string' ? ` (${done})` : ''}\n${note}`, args.full_page === true);
      return { content };
    },
    async console() {
      if (!w) return { content: [text('no window yet: call show first')] };
      const msgs = w.console(consoleMark);
      consoleMark = w.mark();
      if (!msgs.length) return { content: [text('no new console messages')] };
      return { content: [text(msgs.map((m) => `[${m.target}] ${m.level}: ${m.text}`).join('\n'))] };
    },
    async reset(args = {}) {
      if (!state.screen) throw invalid('nothing is shown yet: call show first');
      await present({ screen: state.screen, fixture: state.fixture, theme: state.theme });
      return { content: await shot('reset', args.full_page === true) };
    },
  };

  // One message at a time: the window is a single shared UI.
  let chain = Promise.resolve();
  function handle(m) {
    const run = chain.then(() => dispatch(m));
    chain = run.catch(() => undefined);
    return run;
  }

  async function dispatch(m) {
    const reply = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });
    try {
      switch (m.method) {
        case 'initialize':
          return reply({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'beadweaver-ui-review', version: '1' } });
        case 'ping':
          return reply({});
        case 'tools/list':
          return reply({ tools: TOOLS });
        case 'tools/call': {
          const name = m.params && m.params.name;
          if (!TOOLS.some((t) => t.name === name)) throw oneOf('tool', name, TOOLS.map((t) => t.name));
          try {
            return reply(await tools[name]((m.params && m.params.arguments) || {}));
          } catch (e) {
            if (e instanceof RpcError) throw e;
            return reply({ isError: true, content: [text(`${name} failed: ${e.message}`)] });
          }
        }
        default:
          return m.id === undefined ? undefined : fail(-32601, `Method not found: ${m.method}`);
      }
    } catch (e) {
      if (e instanceof RpcError) return m.id === undefined ? undefined : fail(e.code, e.message);
      return m.id === undefined ? undefined : fail(-32603, e.message);
    }
  }

  /** Closes the window if one was started; safe to call twice. */
  async function close() {
    if (closed) return;
    closed = true;
    if (windowP) {
      try { await (await windowP).close(); } catch { /* the window went first */ }
    }
  }

  return { handle, close, state };
}

function main() {
  // stdout carries only JSON-RPC. VS Code's launcher (@vscode/test-electron) and the window print progress to
  // stdout, which would corrupt the stream: keep the real write for replies and send everything else to stderr.
  const reply = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => process.stderr.write(chunk, ...rest);
  const server = createServer({
    preflight: () => assertBuilt(ROOT),
    openWindow: (o) => require('./window.js').openWindow(o),
    fixtures: require('./fixtures/index.js'),
    log: (m) => process.stderr.write(`ui-review ${m}\n`),
  });
  const rl = readline.createInterface({ input: process.stdin });
  let pending = Promise.resolve();
  rl.on('line', (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    pending = pending.then(async () => {
      const out = await server.handle(m);
      if (out) reply(JSON.stringify(out) + '\n');
    });
  });
  // stdin closing is how Claude Desktop says it is done: answer what is in flight, close the window, leave nothing.
  rl.on('close', () => {
    pending.then(() => server.close()).then(() => process.exit(0), () => process.exit(1));
  });
}

if (require.main === module) {
  main();
}

module.exports = { createServer, SCREENS, TOOLS, THEME_NAMES, ACTIONS, stepExpression };
