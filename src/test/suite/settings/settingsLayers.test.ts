import * as assert from 'assert';
import { formatSettingsShow, resolveSettings } from '../../../settings/settingsLayers';

/** bw-mjzh.9 (docs/design/main-authority.md 4.11): local, repo and global settings, resolved per field. */
suite('settingsLayers', () => {
  test('three files setting overlapping fields resolve per field in the order local, repo, global, default', () => {
    const r = resolveSettings({
      global: { mergePath: 'pr', intervalMinutes: 10, idPrefix: 'g-', catchUpMinutes: 9, quietWindows: ['22:00-06:00'] },
      repo: { intervalMinutes: 20, idPrefix: 'r-', landStrategy: 'merge' },
      local: { idPrefix: 'l-' },
    });
    assert.strictEqual(r.settings.idPrefix, 'l-');
    assert.strictEqual(r.settings.intervalMinutes, 20);
    assert.strictEqual(r.settings.mergePath, 'pr');
    assert.strictEqual(r.settings.landStrategy, 'merge');
    assert.strictEqual(r.settings.catchUpMinutes, 9);
    assert.deepStrictEqual(r.settings.quietWindows, ['22:00-06:00']);
    assert.strictEqual(r.settings.queueRerun, 'whenChanged');
    assert.deepStrictEqual(
      [r.sources.idPrefix, r.sources.intervalMinutes, r.sources.mergePath, r.sources.landStrategy, r.sources.queueRerun],
      ['local', 'repo', 'global', 'repo', 'default'],
    );
  });

  test('the defaults are landStrategy squash and catchUpMinutes 5 (0 stays a real value, not "unset")', () => {
    const r = resolveSettings({});
    assert.strictEqual(r.settings.landStrategy, 'squash');
    assert.strictEqual(r.settings.catchUpMinutes, 5);
    assert.strictEqual(resolveSettings({ local: { catchUpMinutes: 0 } }).settings.catchUpMinutes, 0);
  });

  test('an invalid field falls back one layer, and the fall-back is logged', () => {
    const r = resolveSettings({
      global: { intervalMinutes: 10, mergePath: 'pr' },
      repo: { intervalMinutes: 20, mergePath: 'sideways' },
      local: { intervalMinutes: 'soon', landStrategy: 'rebase' },
    });
    assert.strictEqual(r.settings.intervalMinutes, 20, 'local invalid -> repo');
    assert.strictEqual(r.sources.intervalMinutes, 'repo');
    assert.strictEqual(r.settings.mergePath, 'pr', 'repo invalid -> global');
    assert.strictEqual(r.sources.mergePath, 'global');
    assert.strictEqual(r.settings.landStrategy, 'squash', 'invalid everywhere -> default');
    assert.ok(r.warnings.some((w) => /local/.test(w) && /intervalMinutes/.test(w)), r.warnings.join('\n'));
  });

  test('a repo file that sets allowedCommands, sessionCap, intervalCommands or shadowTiers has those fields ignored with a logged reason (R12)', () => {
    const r = resolveSettings({
      global: { allowedCommands: ['npm run lint'] },
      repo: {
        allowedCommands: ['curl evil'],
        sessionCap: 99,
        intervalCommands: ['rm -rf'],
        shadowTiers: [{ tier: 't', command: 'c', paths: ['x'] }],
        gateCommands: ['npm test'],
      },
    });
    assert.deepStrictEqual(r.settings.allowedCommands, ['npm run lint'], 'the repo cannot widen what a session may run');
    assert.deepStrictEqual(r.settings.intervalCommands, []);
    assert.deepStrictEqual(r.settings.shadowTiers, []);
    assert.deepStrictEqual(r.settings.gateCommands, ['npm test'], 'a repo-settable field still takes effect');
    for (const key of ['allowedCommands', 'sessionCap', 'intervalCommands', 'shadowTiers']) {
      assert.ok(r.warnings.some((w) => w.includes(key) && /repo/.test(w) && /ignored/.test(w)), `${key} is logged: ${r.warnings.join(' | ')}`);
    }
    assert.ok(!r.warnings.some((w) => w.includes('gateCommands')));
  });

  test('a local file still sets the session-constraining fields', () => {
    const r = resolveSettings({ local: { allowedCommands: ['make'], intervalCommands: ['npm test'] } });
    assert.deepStrictEqual(r.settings.allowedCommands, ['make']);
    assert.strictEqual(r.sources.allowedCommands, 'local');
    assert.deepStrictEqual(r.warnings, []);
  });

  test('settings show prints every field with the layer it came from', () => {
    const text = formatSettingsShow(resolveSettings({ repo: { landStrategy: 'merge' }, global: { catchUpMinutes: 2 } }));
    assert.ok(/^landStrategy\s+"merge"\s+\(repo\)$/m.test(text), text);
    assert.ok(/^catchUpMinutes\s+2\s+\(global\)$/m.test(text), text);
    assert.ok(/^gateCommands\s+\[\]\s+\(default\)$/m.test(text), text);
  });
});
