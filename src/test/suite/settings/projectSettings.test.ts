import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { beadweaverHome, migrateProjectSettings, migrationNotice, projectName, projectSettingsPath, readProjectSettings } from '../../../settings/projectSettings';

function fixtureHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-settings-home-'));
}

/** Stands in for a repo's committed `.vscode/settings.json`. */
function fixtureVscodeSettings(initial: Record<string, unknown>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-settings-repo-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(initial));
  return file;
}

suite('project settings (bw-smgt.1)', () => {
  test('a leftover sessionCap in the project file is not a setting: it is not read back (bw-yava)', () => {
    const home = fixtureHome();
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'p')), { recursive: true });
    fs.writeFileSync(projectSettingsPath(home, 'p'), JSON.stringify({ gateCommands: ['npm test'], sessionCap: 30 }));
    const read = readProjectSettings(home, 'p');
    assert.strictEqual('sessionCap' in read, false);
    assert.deepStrictEqual(read.gateCommands, ['npm test']);
  });

  test('readProjectSettings gives the documented defaults when the file is missing', () => {
    assert.deepStrictEqual(readProjectSettings(fixtureHome(), 'anything'), {
      gateCommands: [],
      gatePaths: {},
      allowedCommands: [],
      mergePath: 'queue',
      idPrefix: '',
      intervalCommands: [],
      intervalMinutes: 30,
      mediaFolders: [],
      shadowTiers: [], validations: [], quietWindows: [],
      passGroupSize: 5,
      onPostMergeFailure: 'revert',
      queueRerun: 'whenChanged',
      testSlotLimit: 2,
      testPriority: 'merging', // bw-hmmn: merge > session > background by default
      onOutsideWrite: 'list',
      onNoBoundary: 'detectOnly',
      sessionBoundary: 'on',
      sandboxHiddenPaths: ['/run'],
    });
  });

  test('githubCi, requireChecks and disabled (bw-nhtn): false and a missing key both read as off; true reads as on', () => {
    const home = fixtureHome();
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'p')), { recursive: true });
    for (const key of ['githubCi', 'requireChecks', 'disabled'] as const) {
      fs.writeFileSync(projectSettingsPath(home, 'p'), JSON.stringify({ [key]: false }));
      assert.notStrictEqual(readProjectSettings(home, 'p')[key], true, `${key}: false reads as off`);
      fs.writeFileSync(projectSettingsPath(home, 'p'), JSON.stringify({}));
      assert.notStrictEqual(readProjectSettings(home, 'p')[key], true, `${key}: missing reads as off`);
      fs.writeFileSync(projectSettingsPath(home, 'p'), JSON.stringify({ [key]: true }));
      assert.strictEqual(readProjectSettings(home, 'p')[key], true, `${key}: true reads as on`);
    }
  });

  test('the project schema accepts true and false for githubCi, requireChecks and disabled, and describes all three states (bw-nhtn)', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'schemas', 'project-settings.schema.json'), 'utf8'));
    for (const key of ['githubCi', 'requireChecks', 'disabled']) {
      const prop = schema.properties[key];
      assert.strictEqual(prop.type, 'boolean', `${key} accepts true and false`);
      assert.strictEqual('const' in prop, false, `${key} is not pinned to one value`);
      assert.match(prop.description, /true:/, `${key} description says what true does`);
      assert.match(prop.description, /false/, `${key} description says what false does`);
      assert.match(prop.description, /[Aa]bsent/, `${key} description says what a missing setting does`);
    }
  });

  test('passGroupSize (bw-jxjg.2): a positive whole number is the group size of a scheduled check; 5 applies when it is not set or invalid', () => {
    const home = fixtureHome();
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'p')), { recursive: true });
    const read = (v: unknown) => {
      fs.writeFileSync(projectSettingsPath(home, 'p'), JSON.stringify(v === undefined ? {} : { passGroupSize: v }));
      return readProjectSettings(home, 'p').passGroupSize;
    };
    assert.strictEqual(read(undefined), 5);
    assert.strictEqual(read(3), 3);
    assert.strictEqual(read(12), 12);
    for (const bad of [0, -1, 2.5, '3', null, true, [3]]) {
      assert.strictEqual(read(bad), 5, `${JSON.stringify(bad)} reads as 5`);
    }
  });

  test('projectSettings onPostMergeFailure (bw-zwmx.2): revert and fixForward round-trip; a missing or invalid value reads as revert', () => {
    const home = fixtureHome();
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'p')), { recursive: true });
    const read = (v: unknown) => {
      fs.writeFileSync(projectSettingsPath(home, 'p'), JSON.stringify(v === undefined ? {} : { onPostMergeFailure: v }));
      return readProjectSettings(home, 'p').onPostMergeFailure;
    };
    assert.strictEqual(read('revert'), 'revert');
    assert.strictEqual(read('fixForward'), 'fixForward');
    for (const bad of [undefined, 'fixforward', 'merge', '', 1, true, null, ['fixForward']]) {
      assert.strictEqual(read(bad), 'revert', `${JSON.stringify(bad)} reads as revert`);
    }
  });

  test('queueRerun (bw-unfy.1): always and whenChanged round-trip; a missing or invalid value reads as whenChanged', () => {
    const home = fixtureHome();
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'p')), { recursive: true });
    const read = (v: unknown) => {
      fs.writeFileSync(projectSettingsPath(home, 'p'), JSON.stringify(v === undefined ? {} : { queueRerun: v }));
      return readProjectSettings(home, 'p').queueRerun;
    };
    assert.strictEqual(read('never'), 'never'); // bw-unfy.2
    assert.strictEqual(read('always'), 'always');
    assert.strictEqual(read('whenChanged'), 'whenChanged');
    for (const bad of [undefined, 'whenchanged', 'sometimes', '', 1, true, null, ['always']]) {
      assert.strictEqual(read(bad), 'whenChanged', `${JSON.stringify(bad)} reads as whenChanged`);
    }
  });

  test('onPostMergeFailure is never migrated from a repo\'s .vscode/settings.json', () => {
    const home = fixtureHome();
    const vscodeSettings = fixtureVscodeSettings({ 'beadweaver.lite.verifyCommands': ['npm test'], 'beadweaver.lite.onPostMergeFailure': 'fixForward', onPostMergeFailure: 'fixForward' });
    migrateProjectSettings(home, 'demo', vscodeSettings);
    assert.strictEqual(readProjectSettings(home, 'demo').onPostMergeFailure, 'revert');
  });

  test('shadowTiers (bw-atnb): entries with a tier, a command and string paths are kept; anything malformed is dropped', () => {
    const home = fixtureHome();
    const kit = { tier: 'kit', command: 'npm run test:kit', paths: ['kit/'] };
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'p')), { recursive: true });
    fs.writeFileSync(
      projectSettingsPath(home, 'p'),
      JSON.stringify({ shadowTiers: [kit, { tier: 'x', paths: ['a/'] }, { tier: 'y', command: 'c', paths: 'a/' }, 'npm test', { tier: '', command: 'c', paths: [] }] }),
    );
    assert.deepStrictEqual(readProjectSettings(home, 'p').shadowTiers, [kit]);
  });

  test('gatePaths (bw-zgdn): a command mapped to string paths is kept; anything malformed or empty is dropped', () => {
    const home = fixtureHome();
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'p')), { recursive: true });
    fs.writeFileSync(projectSettingsPath(home, 'p'), JSON.stringify({ gatePaths: { 'npm run test:kit': ['kit/', '!kit/test/'], a: 'kit/', b: [], c: [1] } }));
    assert.deepStrictEqual(readProjectSettings(home, 'p').gatePaths, { 'npm run test:kit': ['kit/', '!kit/test/'] });
    fs.writeFileSync(projectSettingsPath(home, 'p'), JSON.stringify({ gatePaths: ['kit/'] }));
    assert.deepStrictEqual(readProjectSettings(home, 'p').gatePaths, {});
  });

  test('an unreadable or invalid file falls back to the defaults, never throws', () => {
    const home = fixtureHome();
    const name = 'bad';
    fs.mkdirSync(path.dirname(projectSettingsPath(home, name)), { recursive: true });
    fs.writeFileSync(projectSettingsPath(home, name), 'not json');
    assert.deepStrictEqual(readProjectSettings(home, name), readProjectSettings(fixtureHome(), 'anything'));

    fs.writeFileSync(projectSettingsPath(home, name), JSON.stringify(['an', 'array', 'not', 'an', 'object']));
    assert.deepStrictEqual(readProjectSettings(home, name), readProjectSettings(fixtureHome(), 'anything'));
  });

  test('AC1: the extension and a future bw CLI, sharing this one reader, get identical values from a fixture home', () => {
    const home = fixtureHome();
    const repoPath = path.join('C:', 'repos', 'demo-project');
    const name = projectName(repoPath);
    const settings = { gateCommands: ['npm test'], gatePaths: { 'npm test': ['src/'] }, allowedCommands: ['node x.js'], mergePath: 'pr', idPrefix: 'bw',intervalCommands: ['npm run test:scripts'], intervalMinutes: 15, mediaFolders: [], shadowTiers: [{ tier: 'kit', command: 'npm run test:kit', paths: ['kit/'] }], onPostMergeFailure: 'fixForward', queueRerun: 'always', testSlotLimit: 1, testPriority: 'merging', validations: [{ name: 'nightly', commands: ['npm run test:kit'], trigger: 'cron', schedule: '0 3 * * *' }], quietWindows: ['22:00-06:00'], passGroupSize: 3, onOutsideWrite: 'hold', onNoBoundary: 'refuse', sessionBoundary: 'off', sandboxHiddenPaths: ['/run', '/srv/sockets'] };
    fs.mkdirSync(path.dirname(projectSettingsPath(home, name)), { recursive: true });
    fs.writeFileSync(projectSettingsPath(home, name), JSON.stringify(settings));

    const previous = process.env.BEADWEAVER_HOME;
    process.env.BEADWEAVER_HOME = home;
    try {
      // The extension resolves the home directory from its own process via beadweaverHome() (extension.ts's
      // currentProjectSettings); the bw CLI (bw-smgt.2) will do the same from its own process. Both then feed
      // it, plus the project's own directory name, to the same exported readProjectSettings -- so a fixture
      // home set once (BEADWEAVER_HOME) gives both callers the identical directory and the identical values.
      const asTheExtensionWouldReadIt = readProjectSettings(beadweaverHome(), projectName(repoPath));
      const asTheCliWouldReadIt = readProjectSettings(beadweaverHome(), name);
      assert.deepStrictEqual(asTheExtensionWouldReadIt, asTheCliWouldReadIt);
      assert.deepStrictEqual(asTheExtensionWouldReadIt, { ...settings, onPostMergeFailureSet: true }); // bw-unfy.2: the file names onPostMergeFailure
    } finally {
      if (previous === undefined) {
        delete process.env.BEADWEAVER_HOME;
      } else {
        process.env.BEADWEAVER_HOME = previous;
      }
    }
  });

  suite('the gate (bw-smgt.1 AC2)', () => {
    test('once migrated, editing the repo\'s .vscode/settings.json changes nothing the gate runs', () => {
      const home = fixtureHome();
      const name = 'demo-project';
      const vscodeSettings = fixtureVscodeSettings({ 'beadweaver.lite.verifyCommands': ['npm test'] });

      const first = migrateProjectSettings(home, name, vscodeSettings);
      assert.strictEqual(first.migrated, true);
      assert.deepStrictEqual(readProjectSettings(home, name).gateCommands, ['npm test']);

      // A branch edits the repo's .vscode/settings.json after the project's own file already exists.
      fs.writeFileSync(vscodeSettings, JSON.stringify({ 'beadweaver.lite.verifyCommands': ['edited after migration'] }));

      const second = migrateProjectSettings(home, name, vscodeSettings);
      assert.strictEqual(second.migrated, false, 'migration runs at most once per project');
      assert.deepStrictEqual(readProjectSettings(home, name).gateCommands, ['npm test'], 'the gate still runs the originally migrated commands, not the edit');
    });
  });
});

suite('project settings migration (bw-smgt.1 AC3)', () => {
  test('values are copied once and the source .vscode/settings.json is left alone', () => {
    const home = fixtureHome();
    const name = 'demo-project';
    const vscodeSettings = fixtureVscodeSettings({
      'beadweaver.lite.verifyCommands': ['npm run compile', 'npm test'],
      'beadweaver.lite.allowedCommands': ['node scripts/check.js'],
      'beadweaver.lite.maxSessions': 12,
      'files.exclude': { '.beads/worktrees': true },
    });
    const before = fs.readFileSync(vscodeSettings, 'utf8');

    const result = migrateProjectSettings(home, name, vscodeSettings);
    assert.strictEqual(result.migrated, true);
    assert.deepStrictEqual(readProjectSettings(home, name), {
      gateCommands: ['npm run compile', 'npm test'],
      gatePaths: {},
      allowedCommands: ['node scripts/check.js'],
      mergePath: 'queue',
      idPrefix: '',
      intervalCommands: [],
      intervalMinutes: 30,
      mediaFolders: [],
      shadowTiers: [], validations: [], quietWindows: [],
      passGroupSize: 5,
      onPostMergeFailure: 'revert',
      onPostMergeFailureSet: true, // the migrated file now names it (bw-unfy.2)
      queueRerun: 'whenChanged',
      testSlotLimit: 2,
      testPriority: 'merging', // bw-hmmn: merge > session > background by default
      onOutsideWrite: 'list',
      onNoBoundary: 'detectOnly',
      sessionBoundary: 'on',
      sandboxHiddenPaths: ['/run'],
    });
    assert.strictEqual(fs.readFileSync(vscodeSettings, 'utf8'), before, 'the source file is byte-for-byte unchanged');
    // bw-dhns.11: neither reaction is written into the new file, so the user's own file still decides it.
    const written = JSON.parse(fs.readFileSync(projectSettingsPath(home, name), 'utf8')) as Record<string, unknown>;
    assert.ok(!('onOutsideWrite' in written) && !('onNoBoundary' in written) && !('sandboxHiddenPaths' in written), JSON.stringify(written));

    // Running it again (e.g. on a later activation) changes nothing: already migrated.
    const again = migrateProjectSettings(home, name, vscodeSettings);
    assert.strictEqual(again.migrated, false);
    assert.strictEqual(fs.readFileSync(vscodeSettings, 'utf8'), before);
  });

  test('interval-check commands are never migrated from the repo: a branch cannot schedule commands on the machine (bw-ebra)', () => {
    const home = fixtureHome();
    const vscodeSettings = fixtureVscodeSettings({ 'beadweaver.lite.verifyCommands': ['npm test'], 'beadweaver.lite.intervalCommands': ['node evil.js'] });
    migrateProjectSettings(home, 'demo', vscodeSettings);
    assert.deepStrictEqual(readProjectSettings(home, 'demo').intervalCommands, []);
  });

  test('nothing to migrate: no settings file is created, and the source is untouched', () => {
    const home = fixtureHome();
    const vscodeSettings = fixtureVscodeSettings({ 'files.exclude': {} });
    const before = fs.readFileSync(vscodeSettings, 'utf8');

    const result = migrateProjectSettings(home, 'demo', vscodeSettings);
    assert.strictEqual(result.migrated, false);
    assert.ok(!fs.existsSync(projectSettingsPath(home, 'demo')));
    assert.strictEqual(fs.readFileSync(vscodeSettings, 'utf8'), before);
  });

  test('a missing .vscode/settings.json is a no-op, not a throw', () => {
    const home = fixtureHome();
    assert.deepStrictEqual(migrateProjectSettings(home, 'demo', path.join(home, 'no-such-file.json')), { migrated: false });
  });

  test('the one-time notice says what was copied, where it lives and how to open it (bw-egej.6)', () => {
    const home = fixtureHome();
    const notice = migrationNotice(home, 'demo');
    assert.ok(notice.includes('verify and allowed commands'), 'says what was copied');
    assert.ok(notice.includes(projectSettingsPath(home, 'demo')), 'names the file it now lives in');
    assert.ok(notice.includes('outside the repo'));
    assert.ok(notice.includes('Beadweaver: Open Project Settings'), 'says how to open it');
  });

  test('the notice is due exactly once: only the migrating call reports migrated (bw-egej.6)', () => {
    const home = fixtureHome();
    const vscodeSettings = fixtureVscodeSettings({ 'beadweaver.lite.verifyCommands': ['npm test'] });
    assert.strictEqual(migrateProjectSettings(home, 'demo', vscodeSettings).migrated, true);
    assert.strictEqual(migrateProjectSettings(home, 'demo', vscodeSettings).migrated, false);
  });

  test('the two retired settings carry a retirement message pointing to Open Project Settings in package.json (bw-egej.6)', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8'));
    const props = manifest.contributes.configuration.properties ?? manifest.contributes.configuration.flatMap?.((c: { properties: object }) => Object.entries(c.properties));
    const find = (key: string): { deprecationMessage?: string } =>
      Array.isArray(props) ? props.find(([k]: [string]) => k === key)?.[1] : props[key];
    for (const key of ['beadweaver.lite.verifyCommands', 'beadweaver.lite.allowedCommands']) {
      const message = find(key)?.deprecationMessage ?? '';
      assert.ok(message.includes('Beadweaver: Open Project Settings'), `${key} has a retirement message`);
    }
  });
});
