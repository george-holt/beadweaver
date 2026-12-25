import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { recommendedMode } from '../../../backend/stealth';
import { applyChoice, setupModel, type SetupDeps } from '../../../views/setupPage';
import { renderSetup } from '../../../views/setupHtml';
import { deriveIdPrefix, validateIdPrefix, type FolderFacts } from '../../../views/setupNeeds';

function folder(name: string): { home: string; repo: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-setupmodel-'));
  const repo = path.join(base, name);
  fs.mkdirSync(repo, { recursive: true });
  return { home: path.join(base, 'home'), repo };
}

function deps(f: { home: string; repo: string }, facts: FolderFacts, tracked = false): SetupDeps {
  return { home: f.home, repoRoot: f.repo, tracked: () => tracked, folder: () => facts };
}

const FULL: FolderFacts = { hasGit: true, userName: 'Ada', userEmail: 'ada@example.com' };

suite('setup model (bw-dmyj)', () => {
  test('AC1: the branch, identity and prefix fields are present or absent per folder state', () => {
    const f = folder('team-repo');
    const existing = setupModel(deps(f, FULL)).needs;
    assert.strictEqual(existing.branch, undefined, 'a folder with git is not asked for a branch');
    assert.strictEqual(existing.identity, undefined, 'a complete git identity is not asked for');
    assert.ok(existing.idPrefix, 'the prefix is always asked for');

    const empty = setupModel(deps(f, { hasGit: false })).needs;
    assert.ok(empty.branch, 'a folder with no git is asked for a branch');
    assert.deepStrictEqual(empty.identity, { name: true, email: true });

    assert.deepStrictEqual(setupModel(deps(f, { hasGit: true, userEmail: 'a@b.c' })).needs.identity, { name: true, email: false });
    assert.deepStrictEqual(setupModel(deps(f, { hasGit: true, userName: 'Ada' })).needs.identity, { name: false, email: true });
    assert.deepStrictEqual(setupModel(deps(f, { hasGit: true, userName: '  ', userEmail: 'a@b.c' })).needs.identity, { name: true, email: false });

    const html = renderSetup(setupModel(deps(f, { hasGit: false })), 'n');
    assert.match(html, /id="init-branch"/);
    assert.match(html, /id="git-name"/);
    assert.match(html, /id="git-email"/);
    assert.match(html, /id="id-prefix"/);
    const htmlExisting = renderSetup(setupModel(deps(f, FULL)), 'n');
    assert.doesNotMatch(htmlExisting, /id="init-branch"|id="git-name"|id="git-email"/);
    assert.match(htmlExisting, /id="id-prefix"/);
  });

  test('AC2: the branch defaults to init.defaultBranch when set, else main', () => {
    const f = folder('x');
    assert.strictEqual(setupModel(deps(f, { hasGit: false, initDefaultBranch: 'trunk' })).needs.branch?.value, 'trunk');
    assert.strictEqual(setupModel(deps(f, { hasGit: false })).needs.branch?.value, 'main');
    assert.strictEqual(setupModel(deps(f, { hasGit: false, initDefaultBranch: '  ' })).needs.branch?.value, 'main');
    assert.match(renderSetup(setupModel(deps(f, { hasGit: false, initDefaultBranch: 'trunk' })), 'n'), /id="init-branch"[^>]*value="trunk"/);
  });

  test('AC3: the prefix is derived from the folder name the way bd init does, and an invalid prefix is refused', async () => {
    assert.strictEqual(deriveIdPrefix('team-repo'), 'team-repo');
    assert.strictEqual(deriveIdPrefix('My_Cool.App'), 'My_Cool_App');
    assert.strictEqual(deriveIdPrefix('9lives'), 'bd_9lives');
    assert.strictEqual(deriveIdPrefix('ab-'), 'ab');
    assert.strictEqual(setupModel(deps(folder('team-repo'), FULL)).needs.idPrefix.value, 'team-repo');
    assert.strictEqual(setupModel(deps(folder('9lives'), FULL)).needs.idPrefix.value, 'bd_9lives');

    assert.strictEqual(validateIdPrefix('team-repo'), undefined);
    assert.strictEqual(validateIdPrefix('x_y'), undefined);
    for (const bad of ['', 'a b', '9x', 'a.b', '-x', 'a/b']) {
      assert.ok(validateIdPrefix(bad), `"${bad}" is refused`);
    }

    const f = folder('team-repo');
    const d = deps(f, FULL);
    const refused = await applyChoice(d, { mode: 'stealthOn', storeLocation: 'checkout', idPrefix: 'a b' });
    assert.strictEqual(refused.ok, false);
    assert.match(refused.message, /prefix/i);
    assert.strictEqual((await applyChoice(d, { mode: 'stealthOn', storeLocation: 'checkout', idPrefix: 'team-repo' })).ok, true);
  });

  test('AC4: a folder with no git has no preselected mode; an existing repo keeps recommendedMode', async () => {
    const f = folder('x');
    const none = setupModel(deps(f, { hasGit: false }));
    assert.strictEqual(none.preselected, undefined);
    const html = renderSetup(none, 'n');
    assert.doesNotMatch(html, /name="mode"[^>]*checked/);
    assert.doesNotMatch(html, /class="badge"/, 'no suggestion is shown either');

    // The rule for an existing repo is unchanged (stealth.ts recommendedMode).
    assert.strictEqual(setupModel(deps(f, FULL, true)).preselected, recommendedMode(true));
    assert.strictEqual(setupModel(deps(f, FULL, false)).preselected, recommendedMode(false));
    // A recorded choice still wins in a folder that has git.
    assert.strictEqual((await applyChoice(deps(f, FULL), { mode: 'stealthOff' })).ok, true);
    assert.strictEqual(setupModel(deps(f, FULL)).preselected, 'stealthOff');
  });
});
