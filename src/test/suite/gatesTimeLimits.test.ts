import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildLifecycle, timeLimitRows } from '../../gates/lifecycleModel';
import { teamGateEdit, TEAM_SETTINGS_FILE, writeTimeoutsLayer, type GitPort } from '../../gates/writePolicy';
import { projectSettingsPath } from '../../settings/projectSettings';
import { resolveSettings } from '../../settings/settingsLayers';
import { renderGatesPage, renderTimeLimitsEditor } from '../../views/gatesHtml';
import { FakeIssueBackend } from '../fakes/fakeBackend';

/** bw-nfrt: the Gates page shows each command's time limit and edits `gateTimeouts` in a chosen layer. */
const visible = (html: string): string => html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

const commands = ['npm run compile', 'npm test'];
const rows = timeLimitRows(commands, { 'npm test': 25, integration: 40, 'npm run old': 3 });
const limits = { rows, source: 'project' as const };

suite('gates page: time limits', () => {
  test('a row for each gate command, each tier and each other key the setting names, with its effective limit', () => {
    assert.deepStrictEqual(rows.map((r) => [r.key, r.minutes, r.set]), [
      ['npm run compile', 10, undefined],
      ['npm test', 25, 25],
      ['kit', 30, undefined],
      ['integration', 40, 40],
      ['npm run old', 3, 3],
    ]);
  });

  test('the page lists the limits in words, says where set ones come from and offers to edit them', () => {
    const html = renderGatesPage(buildLifecycle(undefined, undefined, undefined, limits), { nonce: 'n', editable: true });
    const text = visible(html);
    assert.ok(/npm test 25 min/.test(text) && /npm run compile 10 min/.test(text), text);
    assert.ok(/Every integration test command 40 min/.test(text) && /project settings/.test(text), text);
    assert.ok(html.includes('data-edit-limits'), 'an edit button');
    assert.ok(!renderGatesPage(buildLifecycle(undefined, undefined, undefined, limits)).includes('<button'), 'read-only page has none');
  });

  test('the editor prefills only the set limits and shows the default as the placeholder', () => {
    const html = renderTimeLimitsEditor(limits, { nonce: 'n' });
    assert.ok(/data-key="npm test"[^>]*value="25"/.test(html), html);
    assert.ok(/data-key="kit"[^>]*value=""[^>]*placeholder="30"/.test(html), html);
    assert.ok(html.includes('data-layer-choice="team"') && html.includes('saveTimeouts'));
  });
});

suite('gates: write time limits', () => {
  let root: string;
  let home: string;
  const source = () => ({ home, name: 'proj', repoRoot: path.join(root, 'repo'), showRepo: () => undefined });
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-limits-'));
    home = path.join(root, 'home');
    fs.mkdirSync(home);
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const read = (file: string): Record<string, unknown> => JSON.parse(fs.readFileSync(file, 'utf8')) as never;

  test('a local write replaces the limits, keeps other keys, is read back and takes effect; an empty list removes the key', () => {
    const file = projectSettingsPath(home, 'proj');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ mergePath: 'pr', gateTimeouts: { kit: 5 } }));
    assert.deepStrictEqual(writeTimeoutsLayer(source(), 'local', { integration: 40 }), { ok: true, layer: 'local', file });
    assert.deepStrictEqual(read(file), { mergePath: 'pr', gateTimeouts: { integration: 40 } });
    assert.deepStrictEqual(resolveSettings({ local: read(file) }).settings.gateTimeouts, { integration: 40 });
    assert.strictEqual(writeTimeoutsLayer(source(), 'local', {}).ok, true);
    assert.deepStrictEqual(read(file), { mergePath: 'pr' });
  });

  test('a value that is not a positive number of minutes is refused and nothing is written', () => {
    const bads: Record<string, number>[] = [{ kit: 0 }, { kit: Number.NaN }, { ' ': 5 }];
    for (const bad of bads) {
      assert.strictEqual(writeTimeoutsLayer(source(), 'global', bad).ok, false);
    }
    assert.ok(!fs.existsSync(path.join(home, 'settings.json')));
  });

  test('a project write makes a bead whose only change is the settings file', async () => {
    const branches = new Map<string, string>();
    const git: GitPort = {
      resolve: async () => 'sha',
      show: async () => JSON.stringify({ gateCommands: ['npm test'], gateTimeouts: { kit: 5 } }),
      commitFile: async (_b, branch, _f, content) => { branches.set(branch, content); },
      changedPaths: async () => [TEAM_SETTINGS_FILE],
    };
    const r = await teamGateEdit({ git, backend: new FakeIssueBackend(), timeouts: { integration: 40 }, by: 'george', baseRef: 'refs/beadweaver/main' });
    assert.strictEqual(r.ok, true);
    if (!r.ok) { return; }
    assert.deepStrictEqual(JSON.parse(branches.get(r.branch) ?? '{}'), { gateCommands: ['npm test'], gateTimeouts: { integration: 40 } });
  });
});
