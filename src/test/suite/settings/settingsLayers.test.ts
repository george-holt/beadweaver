import * as assert from 'assert';
import { gateCommandsOf } from '../../../dispatch/validations';
import { validationsOf } from '../../../settings/projectSettings';
import { formatSettingsShow, makeRepoLayerCache, resolveSettings } from '../../../settings/settingsLayers';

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
      ['local', 'project', 'user', 'project', 'default'],
    );
  });

  test('committed gate commands always run: local adds to them and cannot drop them or narrow their paths (bw-fwqv)', () => {
    const repo = { gateCommands: ['a', 'b'], gatePaths: { b: ['src/'] } };
    const r = resolveSettings({ repo, local: { gateCommands: ['b', 'c'], gatePaths: { b: ['never/'], c: ['kit/'] } }, global: { gateCommands: ['u'] } });
    assert.deepStrictEqual(r.settings.gateCommands, ['a', 'b', 'c']);
    assert.deepStrictEqual(r.settings.gatePaths, { b: ['src/'], c: ['kit/'] });
    assert.strictEqual(r.sources.gateCommands, 'local');

    const emptied = resolveSettings({ repo, local: { gateCommands: [], gatePaths: { a: ['never/'] } } });
    assert.deepStrictEqual([emptied.settings.gateCommands, emptied.settings.gatePaths, emptied.sources.gateCommands], [['a', 'b'], { b: ['src/'] }, 'project']);
  });

  test('a local validation named "gate" does not drop the committed commands (bw-fwqv)', () => {
    const { settings } = resolveSettings({ repo: { gateCommands: ['a'] }, local: { validations: [{ name: 'gate', commands: ['c'], trigger: 'event', on: 'bead.merge-gate' }] } });
    assert.deepStrictEqual(gateCommandsOf(validationsOf(settings)), ['a', 'c']);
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
    assert.strictEqual(r.sources.intervalMinutes, 'project');
    assert.strictEqual(r.settings.mergePath, 'pr', 'project invalid -> user');
    assert.strictEqual(r.sources.mergePath, 'user');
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
      assert.ok(r.warnings.some((w) => w.includes(key) && /^project settings/.test(w) && /ignored/.test(w) && /local and user only/.test(w)), `${key} is logged: ${r.warnings.join(' | ')}`);
    }
    assert.ok(!r.warnings.some((w) => w.includes('gateCommands')));
  });

  test('with nothing set, a write outside the worktree holds the bead and a missing boundary starts with detection only (bw-dhns.12, the user\'s choice)', () => {
    for (const layers of [{}, { local: { onOutsideWrite: 'nonsense', onNoBoundary: 'nonsense' } }]) {
      const { settings } = resolveSettings(layers);
      assert.deepStrictEqual([settings.onOutsideWrite, settings.onNoBoundary], ['hold', 'detectOnly']);
    }
  });

  test('onOutsideWrite and onNoBoundary are set in the local and user layers, and the project layer is ignored (bw-dhns.11)', () => {
    const repo = { onOutsideWrite: 'list', onNoBoundary: 'detectOnly' };
    const user = resolveSettings({ repo, global: { onOutsideWrite: 'hold', onNoBoundary: 'refuse' } });
    assert.deepStrictEqual([user.settings.onOutsideWrite, user.settings.onNoBoundary], ['hold', 'refuse']);
    assert.deepStrictEqual([user.sources.onOutsideWrite, user.sources.onNoBoundary], ['user', 'user']);
    const local = resolveSettings({ local: { onOutsideWrite: 'sendBack' }, global: { onOutsideWrite: 'hold' } });
    assert.deepStrictEqual([local.settings.onOutsideWrite, local.sources.onOutsideWrite], ['sendBack', 'local']);
    const only = resolveSettings({ repo: { onOutsideWrite: 'hold', onNoBoundary: 'refuse' } });
    assert.deepStrictEqual([only.settings.onOutsideWrite, only.settings.onNoBoundary], ['hold', 'detectOnly']);
    for (const key of ['onOutsideWrite', 'onNoBoundary']) {
      assert.ok(only.warnings.some((w) => w.includes(key) && /ignored/.test(w)), only.warnings.join(' | '));
    }
  });

  test('sessionBoundary is on unless the local or user layer turns it off; the project layer cannot (bw-dhns.6)', () => {
    assert.strictEqual(resolveSettings({}).settings.sessionBoundary, 'on');
    assert.strictEqual(resolveSettings({ global: { sessionBoundary: 'off' } }).settings.sessionBoundary, 'off');
    assert.strictEqual(resolveSettings({ local: { sessionBoundary: 'on' }, global: { sessionBoundary: 'off' } }).settings.sessionBoundary, 'on');
    const only = resolveSettings({ repo: { sessionBoundary: 'off' } });
    assert.strictEqual(only.settings.sessionBoundary, 'on');
    assert.ok(only.warnings.some((w) => w.includes('sessionBoundary') && /ignored/.test(w)), only.warnings.join(' | '));
  });

  test('a local file still sets the session-constraining fields', () => {
    const r = resolveSettings({ local: { allowedCommands: ['make'], intervalCommands: ['npm test'] } });
    assert.deepStrictEqual(r.settings.allowedCommands, ['make']);
    assert.strictEqual(r.sources.allowedCommands, 'local');
    assert.deepStrictEqual(r.warnings, []);
  });

  test('bw-btnm: the repo-layer cache reads synchronously once, then serves the last text and refreshes it asynchronously', async () => {
    let syncReads = 0;
    let asyncReads = 0;
    let text = '{"intervalMinutes":20}';
    let clock = 0;
    const cache = makeRepoLayerCache({
      ttlMs: 5000,
      now: () => clock,
      readSync: () => { syncReads++; return text; },
      readAsync: async () => { asyncReads++; return text; },
    });
    for (let i = 0; i < 50; i++) { assert.strictEqual(cache('/repo'), '{"intervalMinutes":20}'); }
    assert.deepStrictEqual([syncReads, asyncReads], [1, 0], 'one sync read for 50 gets');
    text = '{"intervalMinutes":30}';
    clock = 6000;
    assert.strictEqual(cache('/repo'), '{"intervalMinutes":20}', 'stale text is served while the refresh runs');
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(cache('/repo'), '{"intervalMinutes":30}', 'the refreshed text applies on the next get');
    assert.deepStrictEqual([syncReads, asyncReads], [1, 1], 'a stale cache never goes back to a sync read');
  });

  test('settings show prints every field with the layer it came from', () => {
    const text = formatSettingsShow(resolveSettings({ repo: { landStrategy: 'merge' }, global: { catchUpMinutes: 2 } }));
    assert.ok(/^landStrategy\s+"merge"\s+\(project\)$/m.test(text), text);
    assert.ok(/^catchUpMinutes\s+2\s+\(user\)$/m.test(text), text);
    assert.ok(!/\((repo|global|team)\)/.test(text), 'no old layer name is shown');
    assert.ok(/^gateCommands\s+\[\]\s+\(default\)$/m.test(text), text);
  });
});
