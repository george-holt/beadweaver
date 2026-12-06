import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EXPLAINER_VALIDATIONS } from '../../../dispatch/explainerValidations';
import { selectShadowTiers } from '../../../dispatch/shadowRuns';
import { failureTitles } from '../../../dispatch/intervalChecks';
import { mergedTiersOf, parseValidation } from '../../../dispatch/validations';
import { addProjectValidations, projectSettingsPath, readProjectSettings, validationsOf } from '../../../settings/projectSettings';

// bw-zjde: the explainer dry runs as post-merge validations, installed into the local project settings file.

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer-validations-'));
const tiers = () => mergedTiersOf(EXPLAINER_VALIDATIONS);
const runFor = (changed: string[]) => selectShadowTiers(changed, tiers()).map((t) => t.tier);
const ALL = ['explainer-film-plan', 'explainer-sections23', 'explainer-sections457'];

suite('explainer dry runs as post-merge validations (bw-zjde)', () => {
  test('each dry run is its own usable bead.merged entry, one command each', () => {
    assert.deepStrictEqual(EXPLAINER_VALIDATIONS.map((v) => v.name), ALL);
    for (const v of EXPLAINER_VALIDATIONS) {
      assert.deepStrictEqual(parseValidation(JSON.parse(JSON.stringify(v))), v);
      assert.strictEqual(v.commands.length, 1);
      assert.ok(!v.commands[0].includes('--record'), 'a dry run, not a recording');
    }
  });

  test('a merge touching a file the takes depend on runs all three', () => {
    for (const file of ['src/views/gatesHtml.ts', 'src/test/demo/explainerSections457.demo.ts', 'scripts/demo/explainer/run.js', 'scripts/demo/promo/harness.js']) {
      assert.deepStrictEqual(runFor([file]), ALL, file);
    }
  });

  test('a merge touching none of those paths runs none', () => {
    assert.deepStrictEqual(runFor(['src/dispatch/mergeQueue.ts', 'docs/testing.md', 'kit/hooks/bd-claim.js']), []);
  });

  test('a failed take is filed under its own command, which names the take', () => {
    const titles = failureTitles({ failingTests: [], failedCommands: [EXPLAINER_VALIDATIONS[2].commands[0]] } as never);
    assert.deepStrictEqual(titles, ['command failed: npm run demo:explainer -- --section 4,5,7']);
  });

  test('install adds the entries to the local file, keeps other keys, and the table resolves them', () => {
    const h = home();
    fs.mkdirSync(path.dirname(projectSettingsPath(h, 'p')), { recursive: true });
    fs.writeFileSync(projectSettingsPath(h, 'p'), JSON.stringify({ gateCommands: ['npm test'], mode: 'shared', futureKey: 1 }));
    const r = addProjectValidations(h, 'p', EXPLAINER_VALIDATIONS);
    assert.deepStrictEqual(r, { added: ALL, kept: [] });
    const raw = JSON.parse(fs.readFileSync(projectSettingsPath(h, 'p'), 'utf8'));
    assert.strictEqual(raw.futureKey, 1);
    assert.strictEqual(raw.mode, 'shared');
    assert.deepStrictEqual(validationsOf(readProjectSettings(h, 'p')).filter((v) => ALL.includes(v.name)), [...EXPLAINER_VALIDATIONS]);
  });

  test('install twice adds nothing, and never overwrites an entry the human edited', () => {
    const h = home();
    addProjectValidations(h, 'p', EXPLAINER_VALIDATIONS);
    const raw = JSON.parse(fs.readFileSync(projectSettingsPath(h, 'p'), 'utf8'));
    raw.validations[0].paths = ['src/views/gatesHtml.ts'];
    fs.writeFileSync(projectSettingsPath(h, 'p'), JSON.stringify(raw));
    assert.deepStrictEqual(addProjectValidations(h, 'p', EXPLAINER_VALIDATIONS), { added: [], kept: ALL });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(projectSettingsPath(h, 'p'), 'utf8')), raw);
  });

  test('install creates the file when there is none', () => {
    const h = home();
    assert.deepStrictEqual(addProjectValidations(h, 'fresh', EXPLAINER_VALIDATIONS).added, ALL);
    assert.strictEqual(validationsOf(readProjectSettings(h, 'fresh')).length, 3);
  });
});
