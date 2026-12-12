import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gateCommandsOf, mergedTiersOf, type Validation } from '../../../dispatch/validations';
import { verificationSetupCommand } from '../../../dispatch/verificationSetup';
import { projectSettingsPath, readProjectSettings, validationsOf } from '../../../settings/projectSettings';
import { currentTable, setValidationTable } from '../../../settings/setValidations';
import { runSetGateCommands } from '../../../settings/setGateCommands';

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-set-table-'));

const FULL = {
  gateCommands: ['npm run compile', 'npm test', 'npm run test:kit'],
  gatePaths: { 'npm run test:kit': ['kit/', '!kit/test/'] },
  allowedCommands: ['node --test scripts/x.test.js'],
  validations: [
    { name: 'e2e', trigger: 'event', on: 'bead.merged', commands: ['npm run test:e2e'], paths: ['src/ui/'] },
    { name: 'nightly', trigger: 'cron', schedule: '0 2 * * *', commands: ['npm run test:integration'] },
  ],
  quietWindows: ['22:00-06:00'],
  onPostMergeFailure: 'fixForward',
  queueRerun: 'always',
};

/** The file's bytes, or undefined when there is none. */
const bytes = (h: string) => {
  try {
    return fs.readFileSync(projectSettingsPath(h, 'p'), 'utf8');
  } catch {
    return undefined;
  }
};

suite('set-validations writes the whole validations table (bw-smtx)', () => {
  test('AC1: a full table is written and readProjectSettings plus validationsOf return the same entries', () => {
    const h = home();
    const r = setValidationTable(h, 'p', FULL);
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    const s = readProjectSettings(h, 'p');
    assert.deepStrictEqual(s.gateCommands, FULL.gateCommands);
    assert.deepStrictEqual(s.gatePaths, FULL.gatePaths);
    assert.deepStrictEqual(s.allowedCommands, FULL.allowedCommands);
    assert.deepStrictEqual(s.quietWindows, FULL.quietWindows);
    assert.strictEqual(s.onPostMergeFailure, 'fixForward');
    assert.strictEqual(s.queueRerun, 'always');
    const table = validationsOf(s);
    assert.deepStrictEqual(gateCommandsOf(table), FULL.gateCommands);
    assert.deepStrictEqual(mergedTiersOf(table), [{ tier: 'e2e', command: 'npm run test:e2e', paths: ['src/ui/'] }]);
    assert.deepStrictEqual(table.find((v) => v.name === 'nightly'), FULL.validations[1]);
    assert.deepStrictEqual(r.ok && r.table, table);
  });

  test('AC1: the table read back is the table currentTable shows, so a rerun starts from what was saved and writes it unchanged', () => {
    const h = home();
    setValidationTable(h, 'p', FULL);
    const before = bytes(h);
    const shown = currentTable(h, 'p');
    assert.deepStrictEqual(shown.validations?.map((v: Validation) => v.name), ['e2e', 'nightly']);
    assert.strictEqual(setValidationTable(h, 'p', shown).ok, true);
    assert.strictEqual(bytes(h), before);
  });

  test('AC4: only the gate and one after-merge tier: the file holds exactly that, defaults elsewhere, and other keys are kept', () => {
    const h = home();
    fs.mkdirSync(path.dirname(projectSettingsPath(h, 'p')), { recursive: true });
    fs.writeFileSync(projectSettingsPath(h, 'p'), JSON.stringify({ idPrefix: 'jx', mergePath: 'pr' }));
    const r = setValidationTable(h, 'p', {
      gateCommands: ['just test'],
      validations: [{ name: 'slow', trigger: 'event', on: 'bead.merged', commands: ['just e2e'], paths: ['web/'] }],
    });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(JSON.parse(bytes(h) ?? '{}'), { idPrefix: 'jx', mergePath: 'pr', gateCommands: ['just test'], validations: [{ name: 'slow', trigger: 'event', on: 'bead.merged', commands: ['just e2e'], paths: ['web/'] }] });
    const s = readProjectSettings(h, 'p');
    assert.deepStrictEqual([s.gatePaths, s.allowedCommands, s.quietWindows, s.onPostMergeFailure, s.queueRerun], [{}, [], [], 'revert', 'whenChanged']);
  });

  test('AC2: each of these is rejected, with the reason, and the file is left byte for byte as it was', () => {
    const bad: Array<[string, unknown, RegExp]> = [
      ['an unknown trigger', { ...FULL, validations: [{ name: 'x', trigger: 'weekly', commands: ['npm test'] }] }, /trigger/],
      ['a cron that is not five fields', { ...FULL, validations: [{ name: 'x', trigger: 'cron', schedule: '0 2 * *', commands: ['npm test'] }] }, /five fields/],
      ['a command the inert filter refuses', { ...FULL, validations: [{ name: 'x', trigger: 'manual', commands: ['npm test && rm -rf .'] }] }, /refused/],
      ['a gate command the inert filter refuses', { ...FULL, gateCommands: ['npm test; x'] }, /refused/],
      ['an allowed command the inert filter refuses', { ...FULL, allowedCommands: ['$(whoami)'] }, /refused/],
      ['queueRerun never without onPostMergeFailure', { gateCommands: ['npm test'], queueRerun: 'never' }, /onPostMergeFailure/],
      ['a queueRerun that is not one of the three', { ...FULL, queueRerun: 'sometimes' }, /queueRerun/],
      ['an onPostMergeFailure that is not one of the two', { ...FULL, onPostMergeFailure: 'ignore' }, /onPostMergeFailure/],
      ['a quiet window that is not HH:MM-HH:MM', { ...FULL, quietWindows: ['night'] }, /quiet window/],
      ['a path filter for a command that is not a gate command', { ...FULL, gatePaths: { 'npm run other': ['src/'] } }, /gatePaths/],
      ['no gate command', { ...FULL, gateCommands: [] }, /gate command/],
      ['two entries of one name', { ...FULL, validations: [FULL.validations[0], FULL.validations[0]] }, /twice/],
      ['an entry named gate', { ...FULL, validations: [{ name: 'gate', trigger: 'manual', commands: ['npm test'] }] }, /gate/],
      ['a cooldown that is not <n>m|h|d', { ...FULL, validations: [{ name: 'x', trigger: 'cooldown', interval: 'soon', commands: ['npm test'] }] }, /interval/],
      ['an event that is neither merge-gate nor merged', { ...FULL, validations: [{ name: 'x', trigger: 'event', on: 'bead.closed', commands: ['npm test'] }] }, /bead\.merged/],
      ['not an object', 'oops', /object/],
    ];
    for (const [what, input, why] of bad) {
      const h = home();
      fs.mkdirSync(path.dirname(projectSettingsPath(h, 'p')), { recursive: true });
      const start = JSON.stringify({ gateCommands: ['just test'], idPrefix: 'jx' }, null, 2) + '\n';
      fs.writeFileSync(projectSettingsPath(h, 'p'), start);
      const r = setValidationTable(h, 'p', input);
      assert.strictEqual(r.ok, false, what);
      assert.match(r.ok ? '' : r.error, why, what);
      assert.strictEqual(bytes(h), start, `${what}: the file changed`);
    }
    const h = home();
    assert.strictEqual(setValidationTable(h, 'p', { gateCommands: ['npm test'], queueRerun: 'never' }).ok, false);
    assert.strictEqual(bytes(h), undefined, 'no file is created by a rejected write');
  });

  test('AC2: queueRerun never is accepted once onPostMergeFailure is set', () => {
    const h = home();
    assert.strictEqual(setValidationTable(h, 'p', { gateCommands: ['npm test'], onPostMergeFailure: 'revert', queueRerun: 'never' }).ok, true);
    const s = readProjectSettings(h, 'p');
    assert.deepStrictEqual([s.queueRerun, s.onPostMergeFailure, s.onPostMergeFailureSet], ['never', 'revert', true]);
  });

  test('the script entry: <repo> --table <json> writes and prints the read-back; bad json exits 1; --show prints the current table', () => {
    const h = home();
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-set-table-repo-'));
    const ok = runSetGateCommands([repo, '--table', JSON.stringify(FULL)], h);
    assert.strictEqual(ok.exitCode, 0, ok.stdout);
    assert.match(ok.stdout, /read back/);
    assert.match(ok.stdout, /nightly/);
    assert.strictEqual(runSetGateCommands([repo, '--table', '{nope'], h).exitCode, 1);
    assert.strictEqual(runSetGateCommands([repo, '--table', JSON.stringify({ gateCommands: [] })], h).exitCode, 1);
    const shown = runSetGateCommands([repo, '--show'], h);
    assert.strictEqual(shown.exitCode, 0);
    assert.deepStrictEqual(JSON.parse(shown.stdout).gateCommands, FULL.gateCommands);
  });
});

suite('Set Up Validations... session (bw-smtx)', () => {
  test('AC3: the command is declared in package.json and registered in extension.ts under the title the bead names', () => {
    const root = path.resolve(__dirname, '../../../..');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { contributes: { commands: Array<{ command: string; title: string }> } };
    assert.strictEqual(manifest.contributes.commands.find((c) => c.command === 'beadweaver.setUpValidations')?.title, 'Beadweaver: Set Up Validations...');
    assert.match(fs.readFileSync(path.join(root, 'src', 'extension.ts'), 'utf8'), /registerTimed\('beadweaver\.setUpValidations'/);
  });

  test('AC3: the session starts from the project\'s current table: its path rides in the prompt and holds exactly that table', () => {
    const h = home();
    setValidationTable(h, 'p', FULL);
    const file = path.join(h, 'current-validations.json');
    fs.writeFileSync(file, JSON.stringify(currentTable(h, 'p'), null, 2) + '\n');
    const cmd = verificationSetupCommand('C:/ext/scripts/set-gate-commands.js', 'C:/ext/plugin', file.split(path.sep).join('/'));
    assert.ok(cmd?.endsWith(`"/beadweaver-kit:setup-verification C:/ext/scripts/set-gate-commands.js ${file.split(path.sep).join('/')}"`), cmd);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), currentTable(h, 'p'));
    assert.deepStrictEqual(currentTable(h, 'p').gateCommands, FULL.gateCommands);
    // a table file whose path is not shell-inert is left out of the prompt rather than breaking it
    assert.ok(!verificationSetupCommand('C:/ext/s.js', 'C:/ext/plugin', 'C:/my dir/t.json')?.includes('my dir'));
  });
});
