import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MIRRORED_DIRS, mirrorDispatchScripts, refreshStagedScripts, resolveHandoffScript } from '../../../dispatch/stableScripts';

// bw-czub AC2: a session launched under extension version N can still write its handoff after the extension updates to N+1.

const repo = path.resolve(__dirname, '../../../../');

/** A stand-in for an installed extension directory: the real shipped scripts, copied under a versioned name. */
function fakeExtension(root: string, version: string): string {
  const ext = path.join(root, `george-holt.beadweaver-${version}`);
  for (const dir of MIRRORED_DIRS) {
    fs.mkdirSync(path.join(ext, dir), { recursive: true });
    for (const f of fs.readdirSync(path.join(repo, dir)).filter((n) => n.endsWith('.js'))) {
      fs.copyFileSync(path.join(repo, dir, f), path.join(ext, dir, f));
    }
  }
  return ext;
}

suite('the handoff script survives an extension update (bw-czub)', () => {
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-czub-'));
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  test('the path handed to a session names no version, and survives the version directory being deleted', () => {
    const v1 = fakeExtension(root, '1.0.1');
    const dest = path.join(root, 'storage', 'dispatch-scripts');
    const script = resolveHandoffScript(v1, dest);
    assert.ok(script && !/beadweaver-1\.0\.1/.test(script), script);
    fs.rmSync(v1, { recursive: true, force: true }); // the update removes the old version
    for (const rel of ['scripts/dispatch/handoff.js', 'scripts/dispatch/phase.js', 'kit/hooks/lib/handoff.js', 'kit/hooks/lib/main-branch.js', 'kit/hooks/lib/bd-common.js', 'kit/scripts/bw-phase.js']) {
      assert.ok(fs.existsSync(path.join(dest, rel)), `${rel} is staged beside the handoff script`);
    }
    // Running it after the delete is the integration tier's check (src/test/integration/stableScriptsRun.test.ts).
  });

  test('the next version restages the same path with its own scripts', () => {
    const dest = path.join(root, 'storage', 'dispatch-scripts');
    const v1 = fakeExtension(root, '1.0.1');
    const first = mirrorDispatchScripts(v1, dest);
    const v2 = fakeExtension(root, '1.0.2');
    fs.appendFileSync(path.join(v2, 'scripts/dispatch/handoff.js'), '\n// v2\n');
    const second = mirrorDispatchScripts(v2, dest);
    assert.strictEqual(second, first);
    assert.match(fs.readFileSync(second!, 'utf8'), /\/\/ v2/);
  });

  test('activating refreshes a stale copy with no session launched (bw-cjus)', () => {
    const dest = path.join(root, 'storage', 'dispatch-scripts');
    const v1 = fakeExtension(root, '1.0.1');
    mirrorDispatchScripts(v1, dest);
    const v2 = fakeExtension(root, '1.0.2');
    fs.appendFileSync(path.join(v2, 'scripts/dispatch/handoff.js'), '\n// v2\n');
    fs.writeFileSync(path.join(v2, 'kit/hooks/lib/dispatch-labels.js'), '// new in v2\n');
    refreshStagedScripts(v2, path.join(root, 'storage')); // what activate() calls; no launch, no resolveHandoffScript
    assert.match(fs.readFileSync(path.join(dest, 'scripts/dispatch/handoff.js'), 'utf8'), /\/\/ v2/);
    assert.ok(fs.existsSync(path.join(dest, 'kit/hooks/lib/dispatch-labels.js')));
  });

  test('an extension shipping no script resolves to nothing, and a space in the stable path falls back, never throws', () => {
    assert.strictEqual(resolveHandoffScript(path.join(root, 'empty'), path.join(root, 'd')), undefined);
    const v1 = fakeExtension(root, '1.0.1');
    const spaced = path.join(root, 'a b', 'dispatch-scripts');
    assert.strictEqual(mirrorDispatchScripts(v1, spaced), undefined);
    assert.ok(resolveHandoffScript(v1, spaced)?.endsWith('beadweaver-1.0.1/scripts/dispatch/handoff.js'));
  });
});
