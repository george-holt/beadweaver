'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { profileSettings, promoScreenChoice, terminalSessionSettings, sessionCommandSettings, parseShotArgs } = require('./harness.js');

test('parseShotArgs: the embedded store by default; --server-store opts into a server-mode store, --bd-timing times bd calls (bw-tvbc)', () => {
  assert.deepStrictEqual(parseShotArgs([]), { out: undefined, record: false, keep: false, store: 'embedded', bdTiming: false });
  const a = parseShotArgs(['--server-store', '--bd-timing', '--keep']);
  assert.strictEqual(a.store, 'server');
  assert.strictEqual(a.bdTiming, true);
  assert.strictEqual(a.keep, true);
  assert.throws(() => parseShotArgs(['--bogus']), /unexpected argument/);
});
const { resolveScreenEnv } = require('../screen-helper.js');

// The capture machine's screens as getScreens() reported them on 2026-10-19 (bw-vzhd.18).
const CAPTURE_MACHINE = [
  { index: 0, primary: false, x: -1920, y: 0, width: 1920, height: 1080, workX: -1920, workY: 0, workWidth: 1920, workHeight: 1020, scale: 1.5 },
  { index: 1, primary: true, x: 0, y: 0, width: 3840, height: 2160, workX: 0, workY: 0, workWidth: 3840, workHeight: 2100, scale: 1.5 },
];

const physicalRect = (choice) =>
  JSON.parse(resolveScreenEnv({ choice, screensFn: () => CAPTURE_MACHINE, platform: 'win32' }).BW_DEMO_SCREEN_RECT).physical;

test('the promo profile zooms VS Code in two steps', () => {
  assert.strictEqual(profileSettings()['window.zoomLevel'], 2);
});

test('the promo profile sets no session mode: every Lite session is a terminal (bw-eptd.7)', () => {
  assert.ok(!('beadweaver.lite.sessionMode' in profileSettings()));
});

test("the promo profile keeps VS Code's own Chat view closed by default (bw-vzhd.19)", () => {
  assert.strictEqual(profileSettings()['workbench.secondarySideBar.defaultVisibility'], 'hidden');
});

test("the promo profile hides VS Code's own title-bar Chat \"Sign In\" entry (bw-vzhd.19)", () => {
  assert.strictEqual(profileSettings()['chat.titleBar.signIn.enabled'], false);
});

// With AI features on, VS Code 1.151 logs hundreds of "no signed-in session" notices into a take's terminal.
test("the promo profile turns VS Code's built-in AI features off (bw-zvbd)", () => {
  assert.strictEqual(profileSettings()['chat.disableAIFeatures'], true);
});

test("a shot's own settings override the promo profile's defaults (bw-vzhd.22)", () => {
  assert.strictEqual(profileSettings({ 'window.zoomLevel': 0 })['window.zoomLevel'], 0);
});

// bw-vzhd.22, rev 2 shot 2: dispatch goes to hidden terminals, so the shot runs the terminal-mode stand-in.
test('terminalSessionSettings runs fake-terminal-session.js with the real {permissions} flags', () => {
  const s = terminalSessionSettings({ log: 'C:/tmp/session.log', stay: 900 });
  const cmd = s['beadweaver.lite.sessionCommand'];
  assert.match(cmd, /^node "[^"]*scripts\/demo\/fake-terminal-session\.js" \{id\} \{permissions\} --log "C:\/tmp\/session\.log" --stay 900$/);
});

test('terminalSessionSettings passes a forbidden command through to the stand-in (shot 8)', () => {
  const cmd = terminalSessionSettings({ log: 'l.log', forbidden: 'git push --force origin main' })['beadweaver.lite.sessionCommand'];
  assert.match(cmd, / --forbidden "git push --force origin main"/);
});

test('sessionCommandSettings forward-slashes the script path', () => {
  assert.ok(!sessionCommandSettings('x.js', [])['beadweaver.lite.sessionCommand'].includes('\\'));
});

// bw-vzhd.22: a dry run's window must not sit on the person's screens while it runs.
test('a dry run parks the window off screen; --record keeps it on the chosen screen', () => {
  const { runScreenEnv } = require('./harness.js');
  const dry = JSON.parse(runScreenEnv({ record: false, env: {}, screensFn: () => CAPTURE_MACHINE }).BW_DEMO_SCREEN_RECT);
  assert.strictEqual(dry.offscreen, true);
  assert.ok(dry.physical.x >= 3840, 'past the rightmost screen');
  const rec = JSON.parse(runScreenEnv({ record: true, env: {}, screensFn: () => CAPTURE_MACHINE, platform: 'win32' }).BW_DEMO_SCREEN_RECT);
  assert.ok(!rec.offscreen);
  assert.deepStrictEqual(rec.physical, { x: 0, y: 0, width: 3840, height: 2100 });
});

test('a shaped recording window is shorter than its screen, from the top, restored not maximized; a parked one is left (bw-vjme)', () => {
  const { runScreenEnv, shapedScreenEnv } = require('./harness.js');
  const rec = runScreenEnv({ record: true, env: {}, screensFn: () => CAPTURE_MACHINE, platform: 'win32' });
  const shaped = JSON.parse(shapedScreenEnv(rec, { heightPerWidth: 888 / 1920 }).BW_DEMO_SCREEN_RECT);
  assert.deepStrictEqual(shaped.physical, { x: 0, y: 0, width: 3840, height: 1776 }, '3840x1776: the picture under the strip at 4K');
  assert.strictEqual(shaped.maximize, false);
  assert.ok(Math.abs(shaped.dip.height / shaped.dip.width - 888 / 1920) < 1e-3, 'the DIP rect has the same shape');
  assert.strictEqual(shapedScreenEnv(rec, undefined), rec, 'no shape: untouched');
  const dry = runScreenEnv({ record: false, env: {}, screensFn: () => CAPTURE_MACHINE });
  assert.strictEqual(shapedScreenEnv(dry, { heightPerWidth: 0.4625 }), dry, 'a dry run parked off screen is left as it is');
  // screen-helper places a `maximize: false` rect as a restored window.
  const { moveWindowFromEnv } = require('../screen-helper.js');
  let asked;
  moveWindowFromEnv({ BW_DEMO_SCREEN_RECT: JSON.stringify(shaped), BW_DEMO_STORAGE: 'p' }, (_s, _r, o) => { asked = o; return { ok: true }; }, () => undefined);
  assert.strictEqual(shaped.client, true, 'the shape is the client area, under the native title bar (bw-dwuv)');
  assert.deepStrictEqual(asked, { maximize: false, client: true });
});

test('BW_PROMO_VISIBLE=1 leaves a dry run where it opens, to watch it', () => {
  const { runScreenEnv } = require('./harness.js');
  assert.deepStrictEqual(runScreenEnv({ record: false, env: { BW_PROMO_VISIBLE: '1' }, screensFn: () => CAPTURE_MACHINE }), {});
});

test('with BW_DEMO_SCREEN unset, a promo recording uses the primary monitor (the 3840x2100 work area)', () => {
  const choice = promoScreenChoice({}, CAPTURE_MACHINE);
  assert.deepStrictEqual(physicalRect(choice), { x: 0, y: 0, width: 3840, height: 2100 });
});

// bw-uyaj: getScreens() on 2026-11-11, a third 4K monitor added on the far left. Windows' enumeration order (index)
// no longer matches left-to-right order, which is what a numeric BW_DEMO_SCREEN choice counts in.
const THREE_SCREENS = [
  { index: 0, primary: false, x: -1920, y: 0, width: 1920, height: 1080, workX: -1920, workY: 0, workWidth: 1920, workHeight: 1008, scale: 1.5 },
  { index: 1, primary: true, x: 0, y: 0, width: 3840, height: 2160, workX: 0, workY: 0, workWidth: 3840, workHeight: 2088, scale: 1.5 },
  { index: 2, primary: false, x: -5760, y: 0, width: 3840, height: 2160, workX: -5760, workY: 0, workWidth: 3840, workHeight: 2088, scale: 1.5 },
];

test('a promo recording uses the primary monitor even when enumeration order is not left-to-right (bw-uyaj)', () => {
  const choice = promoScreenChoice({}, THREE_SCREENS);
  const rect = JSON.parse(resolveScreenEnv({ choice, screensFn: () => THREE_SCREENS, platform: 'win32' }).BW_DEMO_SCREEN_RECT).physical;
  assert.deepStrictEqual(rect, { x: 0, y: 0, width: 3840, height: 2088 });
});

test('BW_DEMO_SCREEN still overrides the promo monitor', () => {
  const choice = promoScreenChoice({ BW_DEMO_SCREEN: '1' }, CAPTURE_MACHINE);
  assert.strictEqual(choice, '1');
  assert.deepStrictEqual(physicalRect(choice), { x: -1920, y: 0, width: 1920, height: 1020 });
});

// bw-qtsp: a shot run without --out writes its screenshots and recording to scratchOutDir(); they are the run's
// output, wanted most when it failed, so the folder outlives the process either way.
test('scratchOutDir: the output folder is kept at exit, after a pass and after a failure', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { spawnSync } = require('node:child_process');
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'harnesstest-'));
  try {
    for (const tail of ['', 'process.exit(1);', "throw new Error('shot failed');"]) {
      const code = `const d = require(${JSON.stringify(path.join(__dirname, 'harness.js'))}).scratchOutDir('t');
        require('fs').writeFileSync(require('path').join(d, 'shot.png'), 'x');
        console.log(d);
        ${tail}`;
      const env = { ...process.env, TEMP: root, TMP: root, TMPDIR: root };
      delete env.BW_KEEP_TEMP;
      const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env });
      const dir = r.stdout.trim().split(/\r?\n/)[0];
      assert.ok(dir.startsWith(root), `${tail || 'pass'}: ${r.stderr}`);
      assert.ok(fs.existsSync(path.join(dir, 'shot.png')), `${tail || 'pass'}: ${dir} was removed`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
