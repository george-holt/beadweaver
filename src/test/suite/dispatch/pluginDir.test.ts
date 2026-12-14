import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PLUGIN_MISSING_MESSAGE, pluginMissingBlocker, shippedPluginDir } from '../../../dispatch/pluginDir';

suite('a Stealth launch without the shipped plugin dir is refused (bw-jqva)', () => {
  test('Stealth + no plugin dir: refused with a reload-the-window message', () => {
    const msg = pluginMissingBlocker(true, undefined);
    assert.strictEqual(msg, PLUGIN_MISSING_MESSAGE);
    assert.match(msg ?? '', /Reload Window/);
  });

  test('Stealth + plugin dir present: not refused', () => {
    assert.strictEqual(pluginMissingBlocker(true, '/ext/plugin'), undefined);
  });

  test('not Stealth: not refused (the command is not plugin-only there; a dev checkout has no plugin/)', () => {
    assert.strictEqual(pluginMissingBlocker(false, undefined), undefined);
  });
});

suite('shippedPluginDir (bw-jhhv.1)', () => {
  let root: string;
  setup(() => (root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-plugindir-'))));
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  test('resolves plugin/ next to the extension root, forward-slashed', () => {
    fs.mkdirSync(path.join(root, 'plugin'), { recursive: true });
    assert.strictEqual(shippedPluginDir(root), path.join(root, 'plugin').split(path.sep).join('/'));
  });

  test('undefined when the extension has not been built with a plugin (a dev checkout)', () => {
    assert.strictEqual(shippedPluginDir(root), undefined);
  });

  test('plugin isolation: an edit to a bead worktree\'s own kit/ never reaches the plugin a dispatched session loads', () => {
    // The pinned extension install: its plugin/, already built, is what a running Beadweaver always passes
    // to --plugin-dir -- never a path under any bead's own worktree (docs/design/clean-install.md "Plugin-dir
    // delivery").
    const extensionRoot = path.join(root, 'extension');
    fs.mkdirSync(path.join(extensionRoot, 'plugin', 'commands'), { recursive: true });
    fs.writeFileSync(path.join(extensionRoot, 'plugin', 'commands', 'bead.md'), 'original kit content\n');

    // A bead's own worktree, entirely separate from the extension install, with its own (tracked) copy of kit/.
    const worktree = path.join(root, 'worktree');
    fs.mkdirSync(path.join(worktree, 'kit', 'commands'), { recursive: true });
    fs.writeFileSync(path.join(worktree, 'kit', 'commands', 'bead.md'), 'original kit content\n');

    const before = shippedPluginDir(extensionRoot);
    assert.strictEqual(before, path.join(extensionRoot, 'plugin').split(path.sep).join('/'));

    // Edit the worktree's own kit/ -- the thing a bead working on the kit would do.
    fs.writeFileSync(path.join(worktree, 'kit', 'commands', 'bead.md'), 'edited in a bead worktree\n');

    // shippedPluginDir takes only the extension's own root; the worktree is never an input, so the path a
    // dispatched session loads is unchanged, and the plugin's own file on disk is untouched by the edit.
    assert.strictEqual(shippedPluginDir(extensionRoot), before);
    assert.strictEqual(fs.readFileSync(path.join(extensionRoot, 'plugin', 'commands', 'bead.md'), 'utf8'), 'original kit content\n');
  });
});
