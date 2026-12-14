import * as assert from 'assert';
import { MIN_BD_VERSION, checkDependencies, landsByPullRequest, parseVersion, versionAtLeast, type DependencyNeeds, type DependencyPorts } from '../../../views/setupChecks';

const present: DependencyPorts = {
  git: async () => 'git version 2.51.0',
  bd: async () => 'bd version 1.3.1 (c1c4b642a)',
  claude: async () => '/usr/bin/claude',
  gh: async () => 'ok',
  commandsInstalled: () => true,
};
const needs: DependencyNeeds = { home: '/h', repoRoot: '/r', mode: 'stealthOff', landing: undefined, originUrl: undefined };
const ids = async (ports: Partial<DependencyPorts>, over: Partial<DependencyNeeds> = {}): Promise<string[]> =>
  (await checkDependencies({ ...needs, ...over }, { ...present, ...ports })).map((m) => m.id);

suite('setup dependency check (bw-mmxu AC4)', () => {
  test('versions compare by number, not by text', () => {
    assert.deepStrictEqual(parseVersion('bd version 1.3.1 (c1c4b642a)'), [1, 3, 1]);
    assert.strictEqual(parseVersion('no digits'), undefined);
    assert.strictEqual(versionAtLeast([1, 10, 0], [1, 3, 1]), true);
    assert.strictEqual(versionAtLeast([1, 3, 0], [1, 3, 1]), false);
    assert.strictEqual(versionAtLeast([1, 3, 1], parseVersion(MIN_BD_VERSION)!), true);
  });

  test('nothing is reported when everything is present', async () => {
    assert.deepStrictEqual(await ids({}), []);
  });

  test('each missing tool is reported once, with a fix', async () => {
    assert.deepStrictEqual(await ids({ git: async () => undefined }), ['git']);
    assert.deepStrictEqual(await ids({ bd: async () => undefined }), ['bd']);
    assert.deepStrictEqual(await ids({ bd: async () => 'bd version 0.9.0' }), ['bd']);
    assert.deepStrictEqual(await ids({ bd: async () => 'garbled' }), ['bd']);
    assert.deepStrictEqual(await ids({ claude: async () => undefined }), ['claude']);
    const all = await checkDependencies(needs, { ...present, git: async () => undefined, bd: async () => undefined, claude: async () => undefined });
    assert.deepStrictEqual(all.map((m) => m.id), ['git', 'bd', 'claude']);
    assert.ok(all.every((m) => m.label && m.fix.text));
  });

  test('gh is needed only when finished beads land by pull request', async () => {
    const gone: Partial<DependencyPorts> = { gh: async () => 'notInstalled' };
    assert.deepStrictEqual(await ids(gone, { mode: 'stealthOff', landing: 'pullRequest' }), [], 'Stealth off never opens a pull request');
    assert.deepStrictEqual(await ids(gone, { mode: 'stealthOn', landing: 'local' }), []);
    assert.deepStrictEqual(await ids(gone, { mode: 'stealthOn', landing: 'pullRequest' }), ['gh']);
    assert.deepStrictEqual(await ids(gone, { mode: 'stealthOn', landing: undefined, originUrl: 'git@github.com:a/b.git' }), ['gh'], 'decided from a GitHub origin');
    assert.deepStrictEqual(await ids(gone, { mode: 'stealthOn', landing: undefined, originUrl: 'https://example.invalid/a/b.git' }), []);
    assert.deepStrictEqual(await ids({ gh: async () => 'notSignedIn' }, { mode: 'stealthOn', landing: 'pullRequest' }), ['gh']);
    assert.strictEqual(landsByPullRequest('stealthOn', '', undefined), false);
  });
});
