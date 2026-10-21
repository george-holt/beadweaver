'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { profileSettings, promoScreenChoice } = require('./harness.js');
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

test('the promo profile runs the scripted session in the background, not a visible terminal (bw-vzhd.19)', () => {
  assert.strictEqual(profileSettings()['beadweaver.lite.sessionMode'], 'background');
});

test("the promo profile keeps VS Code's own Chat view closed by default (bw-vzhd.19)", () => {
  assert.strictEqual(profileSettings()['workbench.secondarySideBar.defaultVisibility'], 'hidden');
});

test("the promo profile hides VS Code's own title-bar Chat \"Sign In\" entry (bw-vzhd.19)", () => {
  assert.strictEqual(profileSettings()['chat.titleBar.signIn.enabled'], false);
});

test('with BW_DEMO_SCREEN unset, a promo recording uses the primary monitor (the 3840x2100 work area)', () => {
  const choice = promoScreenChoice({}, CAPTURE_MACHINE);
  assert.deepStrictEqual(physicalRect(choice), { x: 0, y: 0, width: 3840, height: 2100 });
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
