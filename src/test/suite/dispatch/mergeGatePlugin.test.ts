import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { shippedPluginDir } from '../../../dispatch/pluginDir';

/**
 * scripts/kit/build-plugin.js is a plain Node script (not compiled TS), required directly the way
 * src/test/suite/index.ts already requires scripts/demo/screen-helper.js and scripts/leak-hook.js.
 */
const { buildPlugin } = require('../../../../scripts/kit/build-plugin.js') as {
  buildPlugin(kitDir: string, outDir: string, dispatchDir: string): void;
};

suite('merge gate source ships inside the plugin (bw-jhhv.2)', () => {
  let root: string;
  setup(() => (root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-mergegate-'))));
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  test('merge gate source: the plugin a dispatched session loads is built once from the extension\'s own scripts/dispatch/, untouched by a later edit to a bead worktree\'s copy', () => {
    // The pinned extension install: its own kit/ and scripts/dispatch/, from which plugin/ is built once.
    const extensionRoot = path.join(root, 'extension');
    const kitDir = path.join(extensionRoot, 'kit');
    fs.mkdirSync(path.join(kitDir, 'commands'), { recursive: true });
    fs.writeFileSync(path.join(kitDir, 'commands', 'bead.md'), 'bead command\n');
    fs.writeFileSync(path.join(kitDir, 'POLICY.md'), 'policy\n');
    const dispatchDir = path.join(extensionRoot, 'scripts', 'dispatch');
    fs.mkdirSync(dispatchDir, { recursive: true });
    fs.writeFileSync(path.join(dispatchDir, 'merge-gate.js'), 'original merge gate source\n');
    fs.writeFileSync(path.join(dispatchDir, 'handoff.js'), 'original handoff source\n');

    buildPlugin(kitDir, path.join(extensionRoot, 'plugin'), dispatchDir);

    const pluginDir = shippedPluginDir(extensionRoot);
    assert.ok(pluginDir, 'buildPlugin should have produced plugin/ next to extensionRoot');
    const gatePath = path.join(pluginDir as string, 'hooks', 'merge-gate.js');
    assert.strictEqual(fs.readFileSync(gatePath, 'utf8'), 'original merge gate source\n');

    // A bead's own worktree -- an entirely separate checkout, never the extension's install -- editing its
    // own copy of scripts/dispatch/merge-gate.js (the thing bw-jhhv.2 is about: "a worktree that edits it
    // changes the gate its own session runs under"). shippedPluginDir takes only the extension's own root,
    // and the plugin on disk was built once from the extension's own scripts/dispatch/, never read live, so
    // neither the resolved path nor the file content a dispatched session loads can move.
    const worktree = path.join(root, 'worktree');
    fs.mkdirSync(path.join(worktree, 'scripts', 'dispatch'), { recursive: true });
    fs.writeFileSync(path.join(worktree, 'scripts', 'dispatch', 'merge-gate.js'), 'edited in a bead worktree\n');

    assert.strictEqual(shippedPluginDir(extensionRoot), pluginDir);
    assert.strictEqual(fs.readFileSync(gatePath, 'utf8'), 'original merge gate source\n');
  });
});
