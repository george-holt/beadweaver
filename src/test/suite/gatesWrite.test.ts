import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { effectiveGates } from '../../gates/readPolicy';
import { gateOverrideOf, setBeadOverride, teamGateEdit, TEAM_SETTINGS_FILE, writeGateLayer, type GitPort } from '../../gates/writePolicy';
import type { GateEntry } from '../../gates/policy';
import { projectSettingsPath } from '../../settings/projectSettings';
import { FakeIssueBackend } from '../fakes/fakeBackend';
import { renderGateEditor } from '../../views/gatesHtml';
import { renderBeadPanel } from '../../views/beadPanelHtml';
import { shortTime } from '../../views/shortTime';

/** bw-uvke.6: editing gates from the Gates page: local and global written and read back, a team edit as a bead, a per-bead override. */
const human = (mode: GateEntry['mode']): GateEntry[] => [{ type: 'human', mode }];

suite('gates: write', () => {
  let root: string;
  let home: string;
  let landed: string | undefined;
  const source = () => ({ home, name: 'proj', repoRoot: path.join(root, 'repo'), showRepo: () => landed });
  const read = (file: string): Record<string, unknown> => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-write-'));
    home = path.join(root, 'home');
    fs.mkdirSync(home);
    landed = undefined;
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('a local edit is written to the project file and read back, keeping other keys', () => {
    const file = projectSettingsPath(home, 'proj');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ mergePath: 'pr' }));
    const r = writeGateLayer(source(), 'local', 'plan', { entries: human('automatic') });
    assert.deepStrictEqual(r, { ok: true, layer: 'local', file });
    const stored = read(file);
    assert.strictEqual(stored.mergePath, 'pr');
    assert.deepStrictEqual((stored.gates as { plan: unknown }).plan, { entries: human('automatic') });
    assert.strictEqual(effectiveGates(source()).policy.plan.entries[0].layer, 'local');
  });

  test('a global edit is written to the global file and read back', () => {
    const r = writeGateLayer(source(), 'global', 'launch', { entries: [{ type: 'check', mode: 'human-before' }] });
    assert.strictEqual(r.ok, true);
    const eff = effectiveGates(source()).policy.launch;
    assert.strictEqual(eff.mode, 'human-before');
    assert.strictEqual(eff.entries[0].layer, 'global');
    assert.ok(fs.existsSync(path.join(home, 'settings.json')));
  });

  test('a malformed value is refused and nothing is written', () => {
    const r = writeGateLayer(source(), 'local', 'merge', { entries: [{ type: 'human', mode: 'sampled' } as GateEntry] });
    assert.strictEqual(r.ok, false);
    assert.ok(!fs.existsSync(projectSettingsPath(home, 'proj')));
  });

  test('a loosening below a team lock is refused with the reason, offering the team layer', () => {
    landed = JSON.stringify({ gates: { merge: { lock: { minimum: 'human-before' }, entries: human('human-before') } } });
    for (const layer of ['local', 'global'] as const) {
      const r = writeGateLayer(source(), layer, 'merge', { entries: human('automatic') });
      assert.strictEqual(r.ok, false);
      if (r.ok) { return; }
      assert.strictEqual(r.offer, 'team');
      assert.ok(r.reason.includes('locked by the project settings') && r.reason.includes('human-before') && r.reason.includes('project layer') && !/\bteam\b/.test(r.reason), r.reason);
    }
    assert.ok(!fs.existsSync(projectSettingsPath(home, 'proj')) && !fs.existsSync(path.join(home, 'settings.json')), 'nothing written');
    // Not looser than the floor: allowed.
    assert.strictEqual(writeGateLayer(source(), 'local', 'merge', { entries: human('human-before') }).ok, true);
  });

  test('the editor says a team-locked gate cannot be loosened and offers the team layer', () => {
    landed = JSON.stringify({ gates: { merge: { lock: { minimum: 'human-before' } } } });
    const html = renderGateEditor('merge', effectiveGates(source()).policy.merge, { nonce: 'n', cspSource: 'c' });
    assert.ok(html.includes('data-layer-choice="team"') && html.includes('data-layer-choice="local"') && html.includes('data-layer-choice="global"'));
    assert.ok(html.includes('locked by the project settings'), 'says the lock');
    const visible = html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ');
    assert.ok(!/\bteam\b|\bglobal\b/i.test(visible), `the editor shows no old layer name: ${visible}`);
    assert.ok(visible.includes('User') && visible.includes('Project'), 'the editor names the user and project layers');
  });

  test('the sample field is present (shown) only on a sampled entry, and the toggle script and blank row follow the mode (bw-dych)', () => {
    const entry = (mode: GateEntry['mode'], sample?: number) =>
      ({ type: 'human', mode, ...(sample ? { sample } : {}), layer: 'default', locked: false, loosened: false }) as never;
    const gate = { gate: 'merge', mode: 'sampled', entries: [entry('sampled', 4), entry('human-before')], ignored: [] } as never;
    const html = renderGateEditor('merge', gate, { nonce: 'n', cspSource: 'c' });
    const rows = html.split('<div class="row" data-entry>').slice(1);
    assert.strictEqual(rows.length, 3, 'two saved rows plus the blank template');
    const shown = (r: string) => /<label data-sample-field(?![^>]*\shidden)[^>]*>/.test(r) && r.includes('name="sample"');
    assert.ok(shown(rows[0]), 'sampled row shows it');
    assert.ok(!shown(rows[1]), 'non-sampled row hides it');
    assert.ok(!shown(rows[2]), 'a new blank entry (approval before) hides it');
    assert.ok(html.includes("addEventListener('change'") && html.includes('data-sample-field'), 'changing Mode toggles it');
  });

  test('a hidden editor field is not displayed: a [hidden] rule outranks .editor label display (bw-surw)', () => {
    // The computed display in a real webview is checked by npm run demo:gate-sample-field; here, the cascade that decides it.
    const html = renderGateEditor('merge', { gate: 'merge', mode: 'human-before', entries: [], ignored: [] } as never, { nonce: 'n', cspSource: 'c' });
    assert.ok(/\.editor \[hidden\]\s*\{\s*display:\s*none;?\s*\}/.test(html), 'a .editor [hidden] { display: none } rule');
    // (0,2,0) beats `.editor label` (0,1,1), so the field is display:none while hidden.
    assert.ok(html.indexOf('.editor [hidden]') > html.indexOf('.editor label {'), 'declared after the label rule');
  });
});

/** An in-memory repo: one base commit's files, and the branches made from it. */
class FakeGit implements GitPort {
  branches = new Map<string, Map<string, string>>();
  constructor(readonly base: Map<string, string>) {}
  async resolve(ref: string): Promise<string | undefined> { return ref === 'refs/beadweaver/main' ? 'base-sha' : undefined; }
  async show(_ref: string, file: string): Promise<string | undefined> { return this.base.get(file); }
  async commitFile(_base: string, branch: string, file: string, content: string): Promise<void> {
    this.branches.set(branch, new Map([...this.base, [file, content]]));
  }
  async changedPaths(branch: string): Promise<string[]> {
    const tip = this.branches.get(branch) ?? this.base;
    return [...new Set([...tip.keys(), ...this.base.keys()])].filter((f) => tip.get(f) !== this.base.get(f)).sort();
  }
}

suite('gates: team edit', () => {
  const baseFiles = (): Map<string, string> => new Map([['src/a.ts', 'a'], [TEAM_SETTINGS_FILE, JSON.stringify({ areas: { docs: ['docs/'] } })]]);

  test('a team-layer edit creates a bead whose branch diff is exactly .beadweaver/settings.json', async () => {
    const git = new FakeGit(baseFiles());
    const backend = new FakeIssueBackend();
    const r = await teamGateEdit({ git, backend, gate: 'merge', value: { lock: { minimum: 'human-before' }, entries: human('human-before') }, by: 'george', baseRef: 'refs/beadweaver/main' });
    assert.strictEqual(r.ok, true);
    if (!r.ok) { return; }
    const bead = await backend.show(r.beadId);
    assert.ok(bead.title.includes('merge') && (bead.acceptanceCriteria ?? '').trim() !== '', 'a bead with criteria');
    assert.strictEqual(r.branch, `bead/${r.beadId}`);
    assert.deepStrictEqual(await git.changedPaths(r.branch), [TEAM_SETTINGS_FILE]);
    const written = JSON.parse(git.branches.get(r.branch)?.get(TEAM_SETTINGS_FILE) ?? '{}') as { areas: unknown; gates: { merge: unknown } };
    assert.deepStrictEqual(written.areas, { docs: ['docs/'] }, 'other keys kept');
    assert.deepStrictEqual(written.gates.merge, { lock: { minimum: 'human-before' }, entries: human('human-before') });
  });

  test('the live policy is unchanged until the edit lands', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-team-'));
    try {
      const landedText = JSON.stringify({});
      const src = { home, name: 'proj', repoRoot: 'unused', showRepo: () => landedText };
      const before = JSON.stringify(effectiveGates(src).policy);
      const git = new FakeGit(new Map([[TEAM_SETTINGS_FILE, landedText]]));
      const r = await teamGateEdit({ git, backend: new FakeIssueBackend(), gate: 'plan', value: { entries: human('automatic') }, by: 'george', baseRef: 'refs/beadweaver/main' });
      assert.strictEqual(r.ok, true);
      assert.strictEqual(JSON.stringify(effectiveGates(src).policy), before, 'the repo layer is read from the landed ref only');
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test('a team edit with no landed ref is refused and creates no bead', async () => {
    const git = new FakeGit(baseFiles());
    git.resolve = async () => undefined;
    const backend = new FakeIssueBackend();
    const r = await teamGateEdit({ git, backend, gate: 'plan', value: { entries: human('automatic') }, by: 'george', baseRef: 'refs/beadweaver/main' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual((await backend.list()).length, 0);
  });
});

suite('gates: bead override', () => {
  const seed = (backend: FakeIssueBackend, over: object = {}): Promise<void> => {
    backend.seed({ id: 'bw-x', title: 't', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over });
    return Promise.resolve();
  };

  test('"Gates for this bead..." writes gate_override with by and at, and reads it back', async () => {
    const backend = new FakeIssueBackend();
    await seed(backend);
    const now = new Date('2026-11-07T10:00:00Z');
    const r = await setBeadOverride({ backend, id: 'bw-x', gate: 'merge', value: { entries: human('automatic') }, by: 'george', now: () => now });
    assert.deepStrictEqual(r, { ok: true });
    const stored = gateOverrideOf(await backend.show('bw-x'));
    assert.deepStrictEqual(stored?.merge, { entries: human('automatic'), by: 'george', at: now.toISOString() });
    const eff = effectiveGates({ home: os.tmpdir(), name: 'none' }, await backend.show('bw-x')).policy.merge;
    assert.strictEqual(eff.entries[0].layer, 'bead', 'the resolver accepts the human record');
  });

  test('a second override keeps the first gate and a blank person is refused', async () => {
    const backend = new FakeIssueBackend();
    await seed(backend);
    await setBeadOverride({ backend, id: 'bw-x', gate: 'merge', value: { entries: human('automatic') }, by: 'g', now: () => new Date() });
    await setBeadOverride({ backend, id: 'bw-x', gate: 'plan', value: { entries: human('human-before') }, by: 'g', now: () => new Date() });
    const stored = gateOverrideOf(await backend.show('bw-x'));
    assert.ok(stored?.merge && stored.plan);
    const r = await setBeadOverride({ backend, id: 'bw-x', gate: 'plan', value: { entries: human('automatic') }, by: ' ', now: () => new Date() });
    assert.strictEqual(r.ok, false);
  });

  test('the bead panel offers "Gates for this bead..." and lists the override with who and when', async () => {
    const backend = new FakeIssueBackend();
    await seed(backend);
    await setBeadOverride({ backend, id: 'bw-x', gate: 'merge', value: { entries: human('automatic') }, by: 'george', now: () => new Date('2026-11-07T10:00:00Z') });
    const issue = await backend.show('bw-x');
    const html = renderBeadPanel({ kind: 'bead', issue, comments: [], dependents: [], testRuns: [], knownLabels: [] } as never, 'n');
    assert.ok(html.includes('id="btn-bead-gates"') && html.includes('Gates for this bead…') && html.includes("type: 'editBeadGates'"));
    assert.ok(html.includes(`by george at ${shortTime('2026-11-07T10:00:00.000Z')}`), 'who and when');
  });

  test('a bead override below a team lock is refused', async () => {
    const backend = new FakeIssueBackend();
    await seed(backend);
    const landed = JSON.stringify({ gates: { merge: { lock: { minimum: 'human-before' } } } });
    const r = await setBeadOverride({ backend, id: 'bw-x', gate: 'merge', value: { entries: human('automatic') }, by: 'g', now: () => new Date(), source: { home: os.tmpdir(), name: 'none', repoRoot: 'x', showRepo: () => landed } });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(gateOverrideOf(await backend.show('bw-x')), undefined);
  });
});
