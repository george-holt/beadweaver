'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createServer, SCREENS, TOOLS, THEME_NAMES } = require('./mcp-server.js');

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

/** A window that records what it was asked and returns canned pixels. */
function fakeWindow(log) {
  const messages = [];
  return {
    async setTheme(t) { log.push(['setTheme', t]); },
    async open(s) { log.push(['open', s]); },
    async loadFixture(fn) { log.push(['loadFixture']); return fn({ workspace: 'W', home: 'H' }); },
    async act(step) { log.push(['act', step]); return true; },
    async tag() { log.push(['tag']); return 't1'; },
    async settle(tag) { log.push(['settle', tag]); return { navigated: false, quiet: true, timedOut: false, waitedMs: 5 }; },
    async capture(o) {
      log.push(['capture', o]);
      const base = { png: PNG, window: PNG, snapshot: '# visible text\nGates\n' };
      if (!o.fullPage) return base;
      return { ...base, scrollHeight: 2000, tiles: [{ png: PNG, top: 0, height: 800 }, { png: PNG, top: 800, height: 800 }, { png: PNG, top: 1200, height: 800 }] };
    },
    mark: () => messages.length,
    console: (m = 0) => messages.slice(m),
    push: (x) => messages.push(x),
    async close() { log.push(['close']); },
  };
}

function setup() {
  const log = [];
  const w = fakeWindow(log);
  let opened = 0;
  const fixtures = {
    FIXTURES: { defaults: { story: 'plain' }, 'three-layers': { story: 'all three' } },
    applyFixture: (ws, home, name) => { log.push(['applyFixture', name]); return fixtures.FIXTURES[name]; },
  };
  const server = createServer({ openWindow: async () => { opened++; return w; }, fixtures, resetLayers: () => log.push(['resetLayers']) });
  const rpc = async (method, params, id = 1) => server.handle({ jsonrpc: '2.0', id, method, params });
  return { log, w, server, rpc, opened: () => opened };
}

test('initialize answers with tools capability', async () => {
  const { rpc } = setup();
  const r = await rpc('initialize', { protocolVersion: '2025-06-18' });
  assert.strictEqual(r.result.protocolVersion, '2025-06-18');
  assert.ok(r.result.capabilities.tools);
  assert.ok(r.result.serverInfo.name);
});

test('a notification gets no reply', async () => {
  const { server } = setup();
  assert.strictEqual(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
});

test('tools/list lists every tool', async () => {
  const { rpc } = setup();
  const r = await rpc('tools/list');
  const names = r.result.tools.map((t) => t.name).sort();
  assert.deepStrictEqual(names, ['act', 'console', 'list_fixtures', 'list_screens', 'reset', 'show']);
  assert.deepStrictEqual(names, TOOLS.map((t) => t.name).sort());
  for (const t of r.result.tools) {
    assert.ok(t.description.length > 40, t.name);
    assert.strictEqual(t.inputSchema.type, 'object');
  }
  assert.match(r.result.tools.find((t) => t.name === 'show').description, /vscode-ux-design/);
  assert.match(r.result.tools.find((t) => t.name === 'show').description, /docs\/design\/conventions\.md/);
});

test('list_screens and list_fixtures need no window and carry stories', async () => {
  const { rpc, opened } = setup();
  const s = await rpc('tools/call', { name: 'list_screens', arguments: {} });
  assert.match(s.result.content[0].text, /gates/);
  assert.match(s.result.content[0].text, /beadweaver\.showGates/);
  const f = await rpc('tools/call', { name: 'list_fixtures', arguments: {} });
  assert.match(f.result.content[0].text, /three-layers/);
  assert.match(f.result.content[0].text, /all three/);
  assert.strictEqual(opened(), 0);
});

test('show returns an image block, a window image, the snapshot, the story and the spec path', async () => {
  const { rpc, log } = setup();
  const r = await rpc('tools/call', { name: 'show', arguments: { screen: 'gates', fixture: 'three-layers', theme: 'hc' } });
  assert.ok(!r.error, JSON.stringify(r.error));
  const images = r.result.content.filter((c) => c.type === 'image');
  assert.strictEqual(images.length, 2);
  for (const i of images) {
    assert.strictEqual(i.mimeType, 'image/png');
    assert.deepStrictEqual(Buffer.from(i.data, 'base64'), PNG);
  }
  const text = r.result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  assert.match(text, /all three/);
  assert.match(text, /docs\/design\/gates\.md/);
  assert.match(text, /# visible text/);
  assert.deepStrictEqual(log.find((l) => l[0] === 'setTheme'), ['setTheme', 'hc']);
  assert.deepStrictEqual(log.find((l) => l[0] === 'applyFixture'), ['applyFixture', 'three-layers']);
});

// ---- bw-bknu: preflight and the checkout statement
const mkServer = (extra) => {
  const log = [];
  const w = fakeWindow(log);
  const fixtures = { FIXTURES: { defaults: { story: 'plain' } }, applyFixture: () => undefined };
  let opened = 0;
  const server = createServer({ openWindow: async () => { opened++; return w; }, fixtures, resetLayers: () => undefined, ...extra });
  return { opened: () => opened, call: (name, args = {}) => server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) };
};

test('show with the build output missing returns an error that asks for the build by its command, and starts no window', async () => {
  const { assertBuilt } = require('./preflight.js');
  const s = mkServer({ preflight: () => assertBuilt('/nowhere', () => false), checkout: 'serving X' });
  const r = await s.call('show', { screen: 'gates' });
  assert.strictEqual(r.result.isError, true);
  const msg = r.result.content[0].text;
  assert.match(msg, /dist\/extension\.js/);
  assert.match(msg, /out\/test\/demo\/cdp\.js/);
  assert.match(msg, /out\/test\/demo\/index\.js/);
  assert.match(msg, /`npm run compile`/);
  assert.match(msg, /`npm run compile:tests`/);
  assert.strictEqual(s.opened(), 0);
});

test('list_screens and the first show state the checkout; later shows do not repeat it', async () => {
  const s = mkServer({ checkout: 'serving the checkout Z:/x, which is a bead worktree under .beads/worktrees' });
  const l = await s.call('list_screens');
  assert.match(l.result.content[0].text, /serving the checkout Z:\/x.*bead worktree under \.beads\/worktrees/);
  const first = (await s.call('show', { screen: 'gates' })).result.content.map((c) => c.text ?? '').join('\n');
  assert.match(first, /serving the checkout Z:\/x/);
  const second = (await s.call('show', { screen: 'gates' })).result.content.map((c) => c.text ?? '').join('\n');
  assert.doesNotMatch(second, /serving the checkout/);
});

// ---- bw-vddq: which build the window runs, and a warning when the output on disk is newer
const allText = (r) => r.result.content.map((c) => c.text ?? '').join('\n');

test('show states the build the window runs and the checkout it came from, and does not warn while nothing changed', async () => {
  const stamp = { root: '/co', commit: 'abc1234', mtimeMs: Date.parse('2026-11-15T10:00:00Z'), files: [{ file: 'dist/extension.js', mtimeMs: Date.parse('2026-11-15T10:00:00Z') }] };
  const s = mkServer({ buildStamp: () => stamp, checkout: 'serving the checkout /co' });
  const t = allText(await s.call('show', { screen: 'gates' }));
  assert.match(t, /build: dist\/ and out\/ compiled 2026-11-15T10:00:00\.000Z, checkout commit abc1234, from [^\n]*co/);
  assert.match(t, /serving the checkout \/co/);
  assert.doesNotMatch(t, /WARNING/);
});

test('rebuilding the output under a running window makes the next show warn and say how to restart', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { buildStamp, BUILD_OUTPUT } = require('./preflight.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-stamp-'));
  try {
    const t0 = new Date('2026-11-15T10:00:00Z');
    for (const b of BUILD_OUTPUT) {
      fs.mkdirSync(path.dirname(path.join(root, b.file)), { recursive: true });
      fs.writeFileSync(path.join(root, b.file), 'x');
      fs.utimesSync(path.join(root, b.file), t0, t0);
    }
    const s = mkServer({ buildStamp: () => buildStamp(root, { gitHead: () => 'abc1234' }) });
    const first = allText(await s.call('show', { screen: 'gates' }));
    assert.match(first, /build: dist\/ and out\/ compiled 2026-11-15T10:00:00\.000Z/);
    assert.doesNotMatch(first, /WARNING/);
    // rebuild: dist/extension.js is rewritten later
    const t1 = new Date('2026-11-15T11:00:00Z');
    fs.utimesSync(path.join(root, 'dist', 'extension.js'), t1, t1);
    const second = allText(await s.call('show', { screen: 'gates' }));
    assert.match(second, /WARNING: the window is running an older build/);
    assert.match(second, /newer: dist\/extension\.js/);
    assert.match(second, /Restart the server/);
    assert.match(second, /2026-11-15T10:00:00\.000Z/); // the running build is still the old one
    assert.strictEqual(s.opened(), 1); // no reload, no second window
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the window starts on the first window tool call and is kept', async () => {
  const { rpc, opened } = setup();
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates', theme: 'light' } });
  assert.strictEqual(opened(), 1);
});

test('close shuts the window; a second close is harmless', async () => {
  const { rpc, server, log } = setup();
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
  await server.close();
  await server.close();
  assert.strictEqual(log.filter((l) => l[0] === 'close').length, 1);
});

for (const [what, args, valid] of [
  ['screen', { screen: 'nope' }, 'gates'],
  ['fixture', { screen: 'gates', fixture: 'nope' }, 'three-layers'],
  ['theme', { screen: 'gates', theme: 'pink' }, 'hc'],
]) {
  test(`an unknown ${what} is a JSON-RPC error naming the valid values`, async () => {
    const { rpc, opened } = setup();
    const r = await rpc('tools/call', { name: 'show', arguments: args });
    assert.strictEqual(r.error.code, -32602);
    assert.match(r.error.message, new RegExp(`unknown ${what}`));
    assert.ok(r.error.message.includes(valid), r.error.message);
    assert.strictEqual(opened(), 0);
  });
}

test('an unknown tool and an unknown method are errors', async () => {
  const { rpc } = setup();
  assert.strictEqual((await rpc('tools/call', { name: 'zap', arguments: {} })).error.code, -32602);
  assert.strictEqual((await rpc('nope')).error.code, -32601);
});

test('act runs a step and returns a new image and snapshot', async () => {
  const { rpc, log } = setup();
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
  const r = await rpc('tools/call', { name: 'act', arguments: { action: 'click', text: 'Merge' } });
  assert.ok(!r.error, JSON.stringify(r.error));
  assert.ok(r.result.content.some((c) => c.type === 'image'));
  assert.ok(r.result.content.some((c) => c.type === 'text' && /visible text/.test(c.text)));
  const step = log.filter((l) => l[0] === 'act' && !l[1].wait).pop()[1];
  assert.ok(step.eval && /Merge/.test(step.eval));
});

test('act tags the page, runs the step, then settles before it captures; a settle timeout is reported', async () => {
  const { rpc, log, w } = setup();
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
  log.length = 0;
  const r = await rpc('tools/call', { name: 'act', arguments: { action: 'click', text: 'Edit this gate…' } });
  const order = log.map((l) => l[0]);
  assert.deepStrictEqual(order.slice(0, 4), ['tag', 'act', 'settle', 'capture']);
  assert.deepStrictEqual(log.find((l) => l[0] === 'settle'), ['settle', 't1']);
  assert.match(r.result.content.at(-1).text, /settled after 5 ms/);
  w.settle = async () => ({ navigated: false, quiet: false, timedOut: true, waitedMs: 10000 });
  const t = await rpc('tools/call', { name: 'act', arguments: { action: 'click', text: 'Edit this gate…' } });
  assert.match(t.result.content.at(-1).text, /had not settled after 10000 ms/);
});

test('act with a command runs it through the window', async () => {
  const { rpc, log } = setup();
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
  await rpc('tools/call', { name: 'act', arguments: { action: 'command', command: 'workbench.action.toggleSidebarVisibility' } });
  assert.deepStrictEqual(log.filter((l) => l[0] === 'act' && !l[1].wait).pop()[1], { command: 'workbench.action.toggleSidebarVisibility', args: undefined });
});

for (const id of ['workbench.action.reloadWindow', 'workbench.action.reloadWindowWithExtensionsDisabled', 'workbench.action.restartExtensionHost', 'Workbench.Action.ReloadWindow']) {
  test(`act refuses ${id} and says to use reset (bw-bskj)`, async () => {
    const { rpc, log } = setup();
    await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
    const before = log.length;
    const r = await rpc('tools/call', { name: 'act', arguments: { action: 'command', command: id } });
    assert.strictEqual(r.error.code, -32602);
    assert.match(r.error.message, /use reset/i);
    assert.strictEqual(log.length, before, 'the window was not touched');
  });
}

test('act before show says to call show first; a bad action names the valid ones', async () => {
  const { rpc } = setup();
  const a = await rpc('tools/call', { name: 'act', arguments: { action: 'click', text: 'x' } });
  assert.match(a.error.message, /show/);
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
  const b = await rpc('tools/call', { name: 'act', arguments: { action: 'dance' } });
  assert.match(b.error.message, /click.*hover.*type.*select.*key.*command.*scroll/);
  const c = await rpc('tools/call', { name: 'act', arguments: { action: 'click' } });
  assert.match(c.error.message, /selector or text/);
});

test('act select chooses an option by its visible text and fires change (bw-nuym AC1)', async () => {
  const { rpc, log } = setup();
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
  const r = await rpc('tools/call', { name: 'act', arguments: { action: 'select', selector: '#scope', text: 'kit-hooks' } });
  assert.ok(!r.error, JSON.stringify(r.error));
  const step = log.filter((l) => l[0] === 'act' && !l[1].wait).pop()[1];
  assert.match(step.eval, /"action":"select"/);
  assert.match(step.eval, /kit-hooks/);
  assert.match(step.eval, /'change'/);
  const bad = await rpc('tools/call', { name: 'act', arguments: { action: 'select', selector: '#scope' } });
  assert.match(bad.error.message, /select needs/);
  const bad2 = await rpc('tools/call', { name: 'act', arguments: { action: 'select', text: 'docs' } });
  assert.match(bad2.error.message, /select needs/);
});

test('act select, run against a DOM, sets the option and fires change; an unknown option names the choices', () => {
  const { stepExpression } = require('./mcp-server.js');
  const events = [];
  const options = ['The whole project', 'kit-hooks', 'docs'].map((t, i) => ({ text: t, value: `v${i}`, innerText: t }));
  const select = {
    tagName: 'SELECT', id: 'scope', options, value: 'v0', selectedIndex: 0, labels: [{ innerText: 'Show the policy for' }],
    focus() { events.push('focus'); },
    scrollIntoView() {},
    dispatchEvent(e) { events.push(`${e.type}:${this.value}`); return true; },
    getClientRects: () => [1],
    getAttribute: () => null,
  };
  Object.defineProperty(select, 'selectedIndex', { get() { return options.findIndex((o) => o.value === this.value); }, set(i) { this.value = options[i].value; } });
  const d = { querySelector: (s) => (s === '#scope' ? select : null), querySelectorAll: () => [select], defaultView: {} };
  const run = (step) => new Function('document_', 'MouseEvent', 'KeyboardEvent', 'Event', `return ${stepExpression(step)}`)(d, class { constructor(t) { this.type = t; } }, class {}, class { constructor(t) { this.type = t; } });
  assert.match(run({ action: 'select', selector: '#scope', text: 'docs' }), /selected docs/);
  assert.strictEqual(select.value, 'v2');
  assert.ok(events.includes('change:v2'), events.join());
  assert.ok(events.includes('input:v2'), events.join());
  assert.throws(() => run({ action: 'select', selector: '#scope', text: 'nope' }), /no option "nope".*The whole project.*kit-hooks.*docs/);
});

test('act key is a trusted-input step for the window, not a page script (bw-nuym AC2)', async () => {
  const { rpc, log } = setup();
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
  await rpc('tools/call', { name: 'act', arguments: { action: 'key', key: 'ArrowDown' } });
  const step = log.filter((l) => l[0] === 'act' && !l[1].wait).pop()[1];
  assert.deepStrictEqual(step, { key: 'ArrowDown', target: 'webview' });
  const bad = await rpc('tools/call', { name: 'act', arguments: { action: 'key' } });
  assert.match(bad.error.message, /key needs/);
});

test('console returns what arrived since the last call', async () => {
  const { rpc, w } = setup();
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
  w.push({ target: 'webview', level: 'error', text: 'boom' });
  const one = await rpc('tools/call', { name: 'console', arguments: {} });
  assert.match(one.result.content[0].text, /boom/);
  const two = await rpc('tools/call', { name: 'console', arguments: {} });
  assert.match(two.result.content[0].text, /no (new )?(console )?messages/i);
});

test('reset reloads the current fixture and screenshots it', async () => {
  const { rpc, log } = setup();
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates', fixture: 'three-layers' } });
  log.length = 0;
  const r = await rpc('tools/call', { name: 'reset', arguments: {} });
  assert.ok(r.result.content.some((c) => c.type === 'image'));
  assert.deepStrictEqual(log.find((l) => l[0] === 'applyFixture'), ['applyFixture', 'three-layers']);
});

test('show with full_page returns ordered tiles that cover the whole scroll height', async () => {
  const { rpc, log } = setup();
  const r = await rpc('tools/call', { name: 'show', arguments: { screen: 'gates', fixture: 'defaults', full_page: true } });
  assert.ok(!r.error, JSON.stringify(r.error));
  assert.deepStrictEqual(log.find((l) => l[0] === 'capture')[1].fullPage, true);
  const images = r.result.content.filter((c) => c.type === 'image');
  assert.strictEqual(images.length, 3 + 1, 'three tiles plus the small window image');
  const text = r.result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  assert.match(text, /full page: 3 tiles covering 0-2000px of 2000px/);
});

test('act scroll scrolls to a selector or text, and can return the full page', async () => {
  const { rpc, log } = setup();
  await rpc('tools/call', { name: 'show', arguments: { screen: 'gates' } });
  const r = await rpc('tools/call', { name: 'act', arguments: { action: 'scroll', text: 'Closed' } });
  assert.ok(!r.error, JSON.stringify(r.error));
  const step = log.filter((l) => l[0] === 'act' && !l[1].wait).pop()[1];
  assert.ok(/scrollIntoView/.test(step.eval) && /Closed/.test(step.eval));
  const bad = await rpc('tools/call', { name: 'act', arguments: { action: 'scroll' } });
  assert.match(bad.error.message, /selector or text/);
});

test('the show and act descriptions say how to reach content below the fold', () => {
  for (const n of ['show', 'act']) {
    const d = TOOLS.find((t) => t.name === n).description;
    assert.match(d, /below the fold/);
    assert.match(d, /full_page/);
  }
  assert.match(TOOLS.find((t) => t.name === 'act').description, /scroll/);
});

// The party-name rule (docs/design/conventions.md, bw-bztz): the user, the agent and Beadweaver; never a pronoun, "person" or "human".
const BANNED_PARTY_WORDS = /\b(I|me|my|we|our|you|your|person|human)\b|\bhuman-(before|after)\b/i;

test('tool descriptions and fixture stories name the parties user, agent and Beadweaver, never I, me, you, your, person or human', () => {
  const { FIXTURES } = require('./fixtures/gates.js');
  const texts = [
    ...TOOLS.map((t) => [`tool ${t.name}`, t.description]),
    ...Object.entries(FIXTURES).map(([n, f]) => [`fixture ${n} story`, f.story]),
  ];
  for (const [what, text] of texts) {
    assert.doesNotMatch(text, BANNED_PARTY_WORDS, `${what} uses a banned party word`);
  }
  const guide = TOOLS.find((t) => t.name === 'list_screens').description;
  for (const word of ['user', 'agent', 'Beadweaver']) {
    assert.match(guide, new RegExp(word), `list_screens names ${word}`);
  }
});

test('the registry holds the Gates page, the bead panel\'s Runs list (bw-vezu) and the Merge form (bw-xyyk), and themes are dark, light, hc', () => {
  assert.deepStrictEqual(Object.keys(SCREENS), ['gates', 'bead-runs', 'bead-page', 'merge-form']);
  assert.strictEqual(SCREENS['merge-form'].command, 'beadweaver.mergeReviewBead');
  assert.strictEqual(SCREENS['merge-form'].viewType, 'beadweaver.decision');
  assert.strictEqual(SCREENS.gates.command, 'beadweaver.showGates');
  assert.strictEqual(SCREENS.gates.viewType, 'beadweaver.gates');
  assert.strictEqual(SCREENS['bead-runs'].command, 'beadweaver.openBead');
  assert.strictEqual(SCREENS['bead-runs'].viewType, 'beadweaver.bead');
  assert.deepStrictEqual(THEME_NAMES, ['dark', 'light', 'hc']);
});

test('a fixture that names its screen is shown on that screen only, and its open arguments reach the window (bw-vezu)', async () => {
  const opens = [];
  const w = {
    loadFixture: async (fn) => fn({ workspace: '/w', home: '/h' }), setTheme: async () => {}, act: async () => {}, mark: () => 0, close: async () => {},
    open: async (screen, o) => { opens.push([screen, o]); },
    capture: async () => ({ png: Buffer.from('p'), window: Buffer.from('w'), snapshot: 'snap' }),
  };
  const fixtures = {
    FIXTURES: { defaults: { story: 'gates story' }, 'bead-runs': { story: 'runs story', screen: 'bead-runs', openArgs: ['demo-x'] } },
    applyFixture: () => undefined,
  };
  const server = createServer({ openWindow: async () => w, fixtures, resetLayers: () => undefined, checkout: 'checkout', buildStamp: () => ({}) });
  const send = async (args) => (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show', arguments: args } }));
  const wrong = await send({ screen: 'gates', fixture: 'bead-runs' });
  assert.match(wrong.error?.message ?? '', /fixture "bead-runs" is for the bead-runs screen, not gates/);
  const right = await send({ screen: 'bead-runs', fixture: 'bead-runs' });
  assert.ok(!right.error, JSON.stringify(right.error));
  assert.deepStrictEqual(opens.at(-1), ['bead-runs', { expect: 'Runs', args: ['demo-x'] }]);
});
