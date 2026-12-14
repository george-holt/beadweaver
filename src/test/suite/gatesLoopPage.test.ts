import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildLifecycle } from '../../gates/lifecycleModel';
import { effectiveGates } from '../../gates/readPolicy';
import { teamGateEdit, TEAM_SETTINGS_FILE, writeGateLayer, writeLoopLayer, type GitPort } from '../../gates/writePolicy';
import { projectSettingsPath } from '../../settings/projectSettings';
import type { Validation } from '../../dispatch/validations';
import { renderGateEditor, renderGatesPage } from '../../views/gatesHtml';
import { FakeIssueBackend } from '../fakes/fakeBackend';

/** bw-tfwx.16: the Gates page lists the project's validations and each gate's loop settings, and edits the loop settings. */
const visible = (html: string): string => html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

const table: Validation[] = [
  { name: 'unit', commands: ['npm test'], trigger: 'event', on: 'bead.merge-gate' },
  { name: 'windows-ci', commands: [], trigger: 'manual', runsOn: 'githubCi', workflow: 'ci.yml', job: 'windows', agentMayRequest: true },
  { name: 'nightly', commands: ['npm run test:all'], trigger: 'cron', schedule: '0 3 * * *' },
];
const settings = { validations: table, mergePath: 'queue' as const, onPostMergeFailure: 'revert' as const };

let root: string;
let home: string;
let landed: string | undefined;
const source = () => ({ home, name: 'proj', repoRoot: path.join(root, 'repo'), showRepo: () => landed });

function env(): void {
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-loop-'));
    home = path.join(root, 'home');
    fs.mkdirSync(home);
    landed = undefined;
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
}

suite('gates page: validation pool', () => {
  env();

  test('the Merge gate lists each validation with where it runs, whether it is required and whether an agent may ask', () => {
    const lifecycle = buildLifecycle(settings, effectiveGates(source()));
    const merge = lifecycle.gates.find((g) => g.id === 'merge')!;
    const rows = merge.validations ?? [];
    assert.deepStrictEqual(rows.map((r) => r.name), ['unit', 'windows-ci', 'nightly']);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    assert.deepStrictEqual([by.unit.where, by.unit.required, by.unit.agentMayAsk], ['this computer', true, false]);
    assert.deepStrictEqual([by['windows-ci'].where, by['windows-ci'].required, by['windows-ci'].agentMayAsk], ['GitHub CI: ci.yml, job windows', false, true]);
    const text = visible(renderGatesPage(lifecycle));
    assert.ok(/windows-ci GitHub CI: ci\.yml, job windows/.test(text), text);
    assert.ok(text.includes('Required') && text.includes('Optional'), 'says which are required');
    assert.ok(text.includes('An agent may ask') && text.includes('An agent may not ask'), 'says who may ask');
  });

  test('a project with no validations says so on the Merge gate', () => {
    const html = renderGatesPage(buildLifecycle({ ...settings, validations: [] }, effectiveGates(source())));
    assert.ok(visible(html).includes('No validations are declared'));
  });
});

suite('gates page: loop settings', () => {
  env();

  test('the gate shows rounds, stop conditions and budget in words, each with the layer it came from', () => {
    landed = JSON.stringify({ gates: { merge: { loop: { failedRounds: 5, optionalRuns: 9, lock: true } } } });
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'proj')), { recursive: true });
    fs.writeFileSync(projectSettingsPath(home, 'proj'), JSON.stringify({ gates: { merge: { loop: { stopOn: ['rounds-spent', 'budget-used'] } } } }));
    const html = renderGatesPage(buildLifecycle(settings, effectiveGates(source())));
    const block = /<div class="loop" data-loop="merge">[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
    assert.ok(block, 'a loop block on the Merge gate');
    const text = visible(block);
    assert.ok(/5 failed rounds/.test(text) && /from project/.test(text), text);
    assert.ok(text.includes('Locked'), 'the project lock shows');
    assert.ok(/9 optional runs/.test(text), text);
    assert.ok(/rounds are spent/.test(text) && /budget is used/.test(text), text);
    assert.ok(/from local/.test(text), 'stop conditions come from local');
    assert.ok(/2 runs at once/.test(text) && /from built-in default/.test(text), text);
    assert.ok(/new push/.test(text), 'what is cancelled');
    assert.ok(!/failedRounds|stopOn|repeated-cause/.test(text), 'no raw setting names');
  });
});

suite('gates: write loop', () => {
  env();
  const read = (file: string): { gates: { merge: { loop: Record<string, unknown>; entries?: unknown } } } => JSON.parse(fs.readFileSync(file, 'utf8')) as never;

  test('a local write sets only the named fields, keeps the rest, and is read back', () => {
    const file = projectSettingsPath(home, 'proj');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ mergePath: 'pr', gates: { merge: { entries: [{ type: 'human', mode: 'human-before' }], loop: { runsAtOnce: 4 } } } }));
    const r = writeLoopLayer(source(), 'local', 'merge', { failedRounds: 7 });
    assert.deepStrictEqual(r, { ok: true, layer: 'local', file });
    const stored = read(file);
    assert.deepStrictEqual(stored.gates.merge.loop, { runsAtOnce: 4, failedRounds: 7 });
    assert.ok(stored.gates.merge.entries, 'entries kept');
    const eff = effectiveGates(source()).loops!.merge;
    assert.deepStrictEqual([eff.values.failedRounds, eff.sources.failedRounds], [7, 'local']);
  });

  test('a user write goes to the user settings file', () => {
    const r = writeLoopLayer(source(), 'global', 'merge', { optionalRuns: 2 });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(read(path.join(home, 'settings.json')).gates.merge.loop.optionalRuns, 2);
  });

  test('an invalid value is refused and nothing is written', () => {
    const r = writeLoopLayer(source(), 'local', 'merge', { failedRounds: -1 });
    assert.strictEqual(r.ok, false);
    assert.ok(!fs.existsSync(projectSettingsPath(home, 'proj')));
  });

  test('a field the project holds with a lock is refused below the project layer, offering the project layer', () => {
    landed = JSON.stringify({ gates: { merge: { loop: { failedRounds: 2, lock: true } } } });
    const r = writeLoopLayer(source(), 'local', 'merge', { failedRounds: 9 });
    assert.strictEqual(r.ok, false);
    if (r.ok) { return; }
    assert.strictEqual(r.offer, 'team');
    assert.ok(r.reason.includes('locked by the project settings') && r.reason.includes('failed rounds') && !/\bteam\b/.test(r.reason), r.reason);
    assert.ok(!fs.existsSync(projectSettingsPath(home, 'proj')));
    assert.strictEqual(writeLoopLayer(source(), 'local', 'merge', { optionalRuns: 1 }).ok, true, 'a field the lock does not hold is allowed');
  });

  test('saving a gate\'s entries keeps the loop settings already in that layer', () => {
    writeLoopLayer(source(), 'local', 'merge', { failedRounds: 7 });
    const w = writeGateLayer(source(), 'local', 'merge', { entries: [{ type: 'human', mode: 'automatic' }] });
    assert.strictEqual(w.ok, true);
    const stored = read(projectSettingsPath(home, 'proj'));
    assert.strictEqual(stored.gates.merge.loop.failedRounds, 7);
    assert.ok(stored.gates.merge.entries);
  });

  test('a project write makes a bead whose only change is the settings file, loop merged into the landed gate', async () => {
    const base = new Map([[TEAM_SETTINGS_FILE, JSON.stringify({ gates: { merge: { entries: [{ type: 'human', mode: 'human-before' }], loop: { runsAtOnce: 3 } } } })]]);
    const branches = new Map<string, string>();
    const git: GitPort = {
      resolve: async () => 'sha',
      show: async (_r, f) => base.get(f),
      commitFile: async (_b, branch, _f, content) => { branches.set(branch, content); },
      changedPaths: async () => [TEAM_SETTINGS_FILE],
    };
    const r = await teamGateEdit({ git, backend: new FakeIssueBackend(), gate: 'merge', loop: { failedRounds: 1 }, by: 'george', baseRef: 'refs/beadweaver/main' });
    assert.strictEqual(r.ok, true);
    if (!r.ok) { return; }
    const written = JSON.parse(branches.get(r.branch) ?? '{}') as { gates: { merge: { loop: unknown; entries: unknown } } };
    assert.deepStrictEqual(written.gates.merge.loop, { runsAtOnce: 3, failedRounds: 1 });
    assert.ok(written.gates.merge.entries, 'entries kept');
    const bad = await teamGateEdit({ git, backend: new FakeIssueBackend(), gate: 'merge', loop: { failedRounds: 1.5 }, by: 'george', baseRef: 'refs/beadweaver/main' });
    assert.strictEqual(bad.ok, false);
  });

  test('the editor shows the loop fields with the current values, and posts only the changed ones', () => {
    const eff = effectiveGates(source());
    const html = renderGateEditor('merge', eff.policy.merge, { nonce: 'n', cspSource: 'c', loop: eff.loops!.merge });
    assert.ok(html.includes('name="failedRounds"') && html.includes('name="optionalRuns"') && html.includes('name="runsAtOnce"'));
    assert.ok(html.includes('name="stopOn"') && html.includes('name="cancelOn"'));
    assert.ok(/name="failedRounds"[^>]*value="3"/.test(html), 'prefilled with the effective value');
    assert.ok(html.includes('loop'), 'the save message carries the loop');
  });
});
