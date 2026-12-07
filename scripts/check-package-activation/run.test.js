'use strict';
// bw-hfgj: check:package-activation downloads VS Code into the shared cache, under a deadline, not into <cwd>/.vscode-test.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { locateVSCode } = require('./run.js');

test('the download is pinned to the shared cache BW_VSCODE_TEST_CACHE names', async () => {
  let seen;
  const got = await locateVSCode(async (opts) => ((seen = opts), '/code'), path.resolve(__dirname, '..', '..'), { BW_VSCODE_TEST_CACHE: '/shared/.vscode-test' });
  assert.strictEqual(got, '/code');
  assert.deepStrictEqual(seen, { cachePath: '/shared/.vscode-test' });
});

test('a download that never finishes fails loudly at the deadline', async () => {
  await assert.rejects(
    locateVSCode(() => new Promise(() => {}), path.resolve(__dirname, '..', '..'), { BW_VSCODE_TEST_CACHE: '/x', BW_VSCODE_DOWNLOAD_DEADLINE_MS: '50' }),
    /did not finish within/,
  );
});
