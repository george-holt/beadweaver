import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gateCommandsOf } from '../../../dispatch/validations';
import { offersVerificationSetup, verificationMissing } from '../../../dispatch/verificationSetup';
import { projectName, projectSettingsPath, readProjectSettings, validationsOf } from '../../../settings/projectSettings';
import { runSetGateCommands, setGateCommands } from '../../../settings/setGateCommands';

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-set-gate-'));

suite('set-gate-commands writes the agreed gate commands (bw-thax.3)', () => {
  test('AC2: the commands land in the project file and readProjectSettings returns them, other keys kept', () => {
    const h = home();
    fs.mkdirSync(path.dirname(projectSettingsPath(h, 'p')), { recursive: true });
    fs.writeFileSync(projectSettingsPath(h, 'p'), JSON.stringify({ idPrefix: 'jx', mergePath: 'pr' }));
    const r = setGateCommands(h, 'p', ['just typecheck', 'just test']);
    assert.deepStrictEqual(r, { ok: true, commands: ['just typecheck', 'just test'], file: projectSettingsPath(h, 'p') });
    const read = readProjectSettings(h, 'p');
    assert.deepStrictEqual([read.gateCommands, read.idPrefix, read.mergePath], [['just typecheck', 'just test'], 'jx', 'pr']);
  });

  test('AC2: an empty list, a blank command and a command the inert filter refuses are rejected and write nothing', () => {
    const h = home();
    for (const bad of [[], ['  '], ['npm test; rm -rf .'], ['npm test && npm run build'], ['echo "x"'], ['$(whoami)'], ['--help']]) {
      const r = setGateCommands(h, 'p', bad);
      assert.strictEqual(r.ok, false, JSON.stringify(bad));
    }
    assert.strictEqual(fs.existsSync(projectSettingsPath(h, 'p')), false);
  });

  test('AC1: the refusal clears as soon as the script has written, with no reload: the next read of the project file is not missing', () => {
    const h = home();
    const missing = () => verificationMissing(gateCommandsOf(validationsOf(readProjectSettings(h, 'p'))));
    assert.ok(offersVerificationSetup(missing() ?? ''), 'refused before');
    assert.strictEqual(setGateCommands(h, 'p', ['just test']).ok, true);
    assert.strictEqual(missing(), undefined);
  });

  test('AC2: the script entry takes <repo> -- <cmd>..., exits 0 and prints the read-back; an empty list exits 1, no separator exits 2', () => {
    const h = home();
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-set-gate-repo-'));
    const ok = runSetGateCommands([repo, '--', 'npm run build', 'npm test'], h);
    assert.strictEqual(ok.exitCode, 0, ok.stdout);
    assert.deepStrictEqual(readProjectSettings(h, projectName(repo)).gateCommands, ['npm run build', 'npm test']);
    assert.strictEqual(runSetGateCommands([repo, '--'], h).exitCode, 1);
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-set-gate-cwd-'));
    assert.strictEqual(runSetGateCommands(['--', 'just test'], h, other).exitCode, 0);
    assert.deepStrictEqual(readProjectSettings(h, projectName(other)).gateCommands, ['just test']);
    assert.strictEqual(runSetGateCommands([repo, 'npm test'], h).exitCode, 2);
    assert.deepStrictEqual(readProjectSettings(h, projectName(repo)).gateCommands, ['npm run build', 'npm test']);
  });
});
