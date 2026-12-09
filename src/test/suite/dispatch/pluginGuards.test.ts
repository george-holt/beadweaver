import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * bw-thax.4: the always-on safety guards ship in the plugin every dispatched session loads, next to the merge gate
 * (epic bw-njnn). Built here from the repo's real kit/, the way `npm run compile` builds plugin/.
 *
 * scripts/kit/build-plugin.js is a plain Node script, required directly (see mergeGatePlugin.test.ts).
 */
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const { buildPlugin, GUARDS } = require(path.join(REPO_ROOT, 'scripts', 'kit', 'build-plugin.js')) as {
  buildPlugin(kitDir: string, outDir: string, dispatchDir: string): void;
  GUARDS: readonly { name: string; matcher: string }[];
};

interface HookGroup {
  matcher: string;
  hooks: { type: string; command: string; timeout?: number }[];
}

const SAFETY_GUARDS = ['bd-claim-guard', 'bd-store-guard', 'process-kill-guard', 'gate-approval-guard', 'forbidden-actions-guard'];

suite('plugin guards: the safety guards ship in the plugin (bw-thax.4)', () => {
  let root: string;
  let plugin: string;
  suiteSetup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pluginguards-'));
    plugin = path.join(root, 'plugin');
    buildPlugin(path.join(REPO_ROOT, 'kit'), plugin, path.join(REPO_ROOT, 'scripts', 'dispatch'));
  });
  suiteTeardown(() => fs.rmSync(root, { recursive: true, force: true }));

  const groups = (): HookGroup[] => (JSON.parse(fs.readFileSync(path.join(plugin, 'hooks', 'hooks.json'), 'utf8')) as { hooks: { PreToolUse: HookGroup[] } }).hooks.PreToolUse;
  const commands = (): string[] => groups().flatMap((g) => g.hooks.map((h) => h.command));

  test('plugin guards: the hooks list registers confinement, store, process-kill, gate-approval and forbidden-actions next to the merge gate', () => {
    assert.deepStrictEqual(GUARDS.map((g) => g.name), SAFETY_GUARDS);
    const all = commands();
    assert.ok(all.some((c) => c.includes('${CLAUDE_PLUGIN_ROOT}/hooks/merge-gate.js')), 'the merge gate stays registered');
    for (const name of SAFETY_GUARDS) {
      const hits = all.filter((c) => c === `node "\${CLAUDE_PLUGIN_ROOT}/hooks/guard.js" ${name}`);
      assert.strictEqual(hits.length, 1, `${name} is registered once, through the plugin's guard runner`);
    }
  });

  test('plugin guards: each guard is matched against the tools the in-repo kit matches it against', () => {
    const fragment = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'kit', 'settings.fragment.json'), 'utf8')) as { hooks: { PreToolUse: HookGroup[] } };
    for (const name of SAFETY_GUARDS) {
      const inRepo = fragment.hooks.PreToolUse.find((g) => g.hooks.some((h) => h.command.endsWith(`run.js" ${name}`)));
      const shipped = groups().find((g) => g.hooks.some((h) => h.command.endsWith(`guard.js" ${name}`)));
      assert.ok(inRepo && shipped, `${name} is in both hook lists`);
      assert.strictEqual(shipped.matcher, inRepo.matcher, `${name} matcher`);
    }
  });

  test('plugin guards: every guard file and everything it requires is inside the plugin', () => {
    const hooksDir = path.join(plugin, 'hooks');
    assert.ok(fs.existsSync(path.join(hooksDir, 'guard.js')), 'the guard runner');
    const seen = new Set<string>();
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      assert.ok(fs.existsSync(file), `${path.relative(plugin, file)} is shipped`);
      if (!file.endsWith('.js')) return;
      const source = fs.readFileSync(file, 'utf8');
      for (const m of source.matchAll(/require\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g)) {
        const base = path.resolve(path.dirname(file), m[2]);
        const found = [base, `${base}.js`, `${base}.json`, path.join(base, 'index.js')].find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
        assert.ok(found, `${path.relative(plugin, file)} requires ${m[2]}, which is not in the plugin`);
        assert.ok(!path.relative(plugin, found).startsWith('..'), `${m[2]} resolves outside the plugin`);
        walk(found);
      }
    };
    for (const name of SAFETY_GUARDS) walk(path.join(hooksDir, `${name}.js`));
  });
});
