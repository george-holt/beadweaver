'use strict';

// bw-cpbw: the extest template is built from the local VS Code cache (no network), a half-extracted one is rejected,
// and the post-launch ElementNotInteractable flake is retried once.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const T = require('./extest-template.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-extest-tpl-test-'));
const touch = (...p) => {
  const f = path.join(...p);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, 'x');
  return f;
};
const W = 'win32';

function cacheWith(versions, { driver = true, nested = true } = {}) {
  const cache = tmp();
  for (const v of versions) {
    touch(cache, `vscode-win32-x64-archive-${v}`, 'Code.exe');
    if (nested) touch(cache, `vscode-win32-x64-archive-${v}`, 'abc123', 'resources', 'app', 'ThirdPartyNotices.txt');
  }
  if (driver) touch(cache, 'chromedriver-win64', 'chromedriver.exe');
  return cache;
}

test('newestCachedCode picks the highest complete version, comparing numerically (1.146.0 over 1.99.0, 1.145.3 over 1.145.2)', () => {
  const cache = cacheWith(['1.99.0', '1.146.0', '1.145.2', '1.145.3']);
  fs.mkdirSync(path.join(cache, 'vscode-win32-x64-archive-1.200.0')); // a partial extraction: no Code.exe
  assert.strictEqual(T.newestCachedCode(cache, W).version, '1.146.0');
  assert.strictEqual(T.newestCachedCode(tmp(), W), undefined);
});

test('assembleFromCache builds a usable offline template: VS Code, ChromeDriver, hoisted ThirdPartyNotices, offline marker', () => {
  const cache = cacheWith(['1.145.0', '1.146.0']);
  const tpl = path.join(tmp(), 'tpl');
  assert.strictEqual(T.assembleFromCache(cache, tpl, W), '1.146.0');
  assert.ok(T.templateUsable(tpl, W));
  assert.ok(fs.existsSync(path.join(tpl, T.CODE_DIR, 'resources', 'app', 'ThirdPartyNotices.txt')), 'extest reads this path');
  assert.strictEqual(fs.readFileSync(path.join(tpl, T.OFFLINE_MARKER), 'utf8'), '1.146.0');
});

test('assembleFromCache writes nothing when the cache has no VS Code or no ChromeDriver', () => {
  for (const cache of [cacheWith([]), cacheWith(['1.146.0'], { driver: false })]) {
    const tpl = path.join(tmp(), 'tpl');
    assert.strictEqual(T.assembleFromCache(cache, tpl, W), undefined);
    assert.ok(!fs.existsSync(tpl));
  }
});

test('templateUsable rejects a half-extracted template (the folders exist, Code.exe does not)', () => {
  const tpl = tmp();
  fs.mkdirSync(path.join(tpl, T.CODE_DIR, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(tpl, T.DRIVER_DIR));
  assert.strictEqual(T.templateUsable(tpl, W), false);
});

test('saveChromedriver keeps a built template\'s driver for later offline builds, once', () => {
  const tpl = tmp();
  touch(tpl, T.DRIVER_DIR, 'chromedriver.exe');
  const cache = tmp();
  assert.strictEqual(T.saveChromedriver(tpl, cache), true);
  assert.ok(T.cachedChromedriver(cache));
  assert.strictEqual(T.saveChromedriver(tpl, cache), false);
});

test('withOffline adds --offline to setup-and-run only for a cache-built template', () => {
  const cache = cacheWith(['1.146.0']);
  const tpl = path.join(tmp(), 'tpl');
  assert.deepStrictEqual(T.withOffline(['setup-and-run', 'x.js'], tpl), ['setup-and-run', 'x.js']);
  T.assembleFromCache(cache, tpl, W);
  assert.deepStrictEqual(T.withOffline(['setup-and-run', 'x.js'], tpl), ['setup-and-run', 'x.js', '--offline']);
  assert.deepStrictEqual(T.withOffline(['setup-and-run', '--offline'], tpl), ['setup-and-run', '--offline']);
  assert.deepStrictEqual(T.withOffline(['get-vscode'], tpl), ['get-vscode']);
});

test('retryLaunchFlake retries ElementNotInteractableError once after settling, and nothing else', async () => {
  let calls = 0;
  let settled = 0;
  const flaky = async () => {
    if (++calls === 1) throw Object.assign(new Error('element not interactable'), { name: 'ElementNotInteractableError' });
    return 'ok';
  };
  assert.strictEqual(await T.retryLaunchFlake(flaky, async () => settled++), 'ok');
  assert.deepStrictEqual([calls, settled], [2, 1]);

  assert.ok(T.isLaunchFlake(new Error('WebviewMixin.switchToFrame: webview iframe was not found within 20000ms.')));

  calls = 0;
  await assert.rejects(T.retryLaunchFlake(async () => { calls++; throw new Error('boom'); }), /boom/);
  assert.strictEqual(calls, 1);

  calls = 0;
  await assert.rejects(T.retryLaunchFlake(async () => { calls++; throw Object.assign(new Error('x'), { name: 'ElementNotInteractableError' }); }), /x/);
  assert.strictEqual(calls, 2);
});
