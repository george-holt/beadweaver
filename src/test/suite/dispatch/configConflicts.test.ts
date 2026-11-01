import * as assert from 'assert';
import * as path from 'path';
import { CommandFs } from '../../../dispatch/commandShadow';
import { detectConfigConflicts, signInFinding } from '../../../dispatch/configConflicts';

const CFG = path.join('/home', 'u', '.claude');
const MANAGED = path.join('/prog', 'ClaudeCode');
const roots = { configDir: CFG, configDirOverridden: false, managedDir: MANAGED };

function fsOf(files: Record<string, string>): CommandFs {
  return { exists: (p) => p in files, readText: (p) => files[p] };
}
const codes = (fs: CommandFs, r = roots) => detectConfigConflicts(r, fs).map((f) => f.code);

suite('configConflicts (docs/design/clean-install.md section 5)', () => {
  test('nothing present: no findings', () => {
    assert.deepStrictEqual(detectConfigConflicts(roots, fsOf({})), []);
  });

  test('managed settings with hooks and permissions: notice naming the file and the keys', () => {
    const file = path.join(MANAGED, 'managed-settings.json');
    const [f] = detectConfigConflicts(roots, fsOf({ [file]: JSON.stringify({ hooks: {}, permissions: {} }) }));
    assert.strictEqual(f.code, 'managed-settings');
    assert.strictEqual(f.severity, 'notice');
    assert.strictEqual(f.file, file);
    assert.match(f.message, /hooks and permissions/);
  });

  test('managed settings with neither key, or unparseable', () => {
    const file = path.join(MANAGED, 'managed-settings.json');
    assert.deepStrictEqual(codes(fsOf({ [file]: '{"theme":"dark"}' })), []);
    const [f] = detectConfigConflicts(roots, fsOf({ [file]: '{not json' }));
    assert.strictEqual(f.severity, 'notice');
    assert.match(f.message, /could not be parsed/);
  });

  test('managed CLAUDE.md: notice naming the file', () => {
    const file = path.join(MANAGED, 'CLAUDE.md');
    const [f] = detectConfigConflicts(roots, fsOf({ [file]: '' }));
    assert.deepStrictEqual([f.code, f.severity, f.file], ['managed-claude-md', 'notice', file]);
  });

  test('user CLAUDE.md in the config dir: notice naming the file', () => {
    const file = path.join(CFG, 'CLAUDE.md');
    const [f] = detectConfigConflicts(roots, fsOf({ [file]: '' }));
    assert.deepStrictEqual([f.code, f.severity, f.file], ['user-claude-md', 'notice', file]);
  });

  test('CLAUDE_CONFIG_DIR overridden: notice naming the directory, and the CLAUDE.md is looked for there', () => {
    const dir = path.join('/elsewhere', 'cfg');
    const r = { ...roots, configDir: dir, configDirOverridden: true };
    const found = detectConfigConflicts(r, fsOf({ [path.join(dir, 'CLAUDE.md')]: '' }));
    assert.deepStrictEqual(found.map((f) => f.code), ['user-claude-md', 'config-dir-override']);
    assert.strictEqual(found[1].file, dir);
  });

  test('installed plugins registry: notice naming the registry', () => {
    const file = path.join(CFG, 'plugins', 'installed_plugins.json');
    const [f] = detectConfigConflicts(roots, fsOf({ [file]: '{}' }));
    assert.deepStrictEqual([f.code, f.severity, f.file], ['user-plugins', 'notice', file]);
  });

  test('not signed in: "Not logged in" maps to a blocks finding; a normal reply does not', () => {
    const f = signInFinding('Not logged in · Please run /login');
    assert.strictEqual(f?.severity, 'blocks');
    assert.strictEqual(f?.code, 'not-signed-in');
    assert.strictEqual(signInFinding('OK'), undefined);
  });
});
