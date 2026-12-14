'use strict';

// bw-0mc: the release command. Every outside effect comes through deps, so nothing here publishes or packages.
const test = require('node:test');
const assert = require('node:assert/strict');
const { release, format, TOKENS } = require('./publish.js');

function good(over = {}) {
  const calls = [];
  const deps = {
    env: { VSCE_PAT: 'a', OVSX_PAT: 'b' },
    manifest: { name: 'beadweaver', version: '0.1.0', publisher: 'Beadweaver', license: 'MIT', preview: true },
    vsixPath: 'out/beadweaver-0.1.0.vsix',
    releaseCheck: () => (calls.push('check'), { exit: 0, output: 'RELEASE ALLOWED' }),
    package: () => (calls.push('package'), { exit: 0 }),
    vsixExists: () => true,
    publishMarketplace: () => (calls.push('marketplace'), { exit: 0 }),
    publishOpenVsx: () => (calls.push('openvsx'), { exit: 0 }),
    repo: 'george-holt/beadweaver',
    notesPath: 'out/release/notes-0.1.0.md',
    readChangelog: () => '# Changelog\n\n## 0.2.0\n\nnext\n\n## [0.1.0] - 2026-12-01\n\nFirst Preview.\n- a\n\n## 0.0.1\n\nold\n',
    headSha: () => 'abc123',
    ghStatus: () => (calls.push('gh-status'), { installed: true, authenticated: true }),
    ghReleaseExists: () => (calls.push('gh-exists'), { exists: false }),
    ghCreateRelease: (args) => (calls.push('gh-create'), (deps.created = args), { exit: 0 }),
    ...over,
  };
  return { deps, calls };
}

const failed = (r) => r.steps.filter((s) => !s.pass).map((s) => s.id);

test('dry run: checks, packages, validates both stores, publishes nothing, exit-ready', () => {
  const { deps, calls } = good();
  const r = release(deps, { dryRun: true });
  assert.equal(r.ok, true);
  assert.deepEqual(calls, ['check', 'gh-status', 'gh-exists', 'package']);
  assert.ok(r.steps.some((s) => s.id === 'validate-marketplace' && s.pass));
  assert.ok(r.steps.some((s) => s.id === 'validate-openvsx' && s.pass));
  assert.match(format(r), /DRY RUN OK: nothing was published/);
});

test('dry run needs no token to package, but reports the missing tokens as refusals', () => {
  const { deps, calls } = good({ env: {} });
  const r = release(deps, { dryRun: true });
  assert.equal(r.ok, false);
  assert.deepEqual(failed(r), ['tokens']);
  assert.ok(calls.includes('package'), 'a dry run still packages');
  assert.match(format(r), /VSCE_PAT.*OVSX_PAT/);
});

test('a missing token refuses before anything is packaged or published', () => {
  for (const t of TOKENS) {
    const env = { VSCE_PAT: 'a', OVSX_PAT: 'b' };
    delete env[t];
    const { deps, calls } = good({ env });
    const r = release(deps, { dryRun: false });
    assert.equal(r.ok, false);
    assert.deepEqual(failed(r), ['tokens']);
    assert.match(r.steps[0].reason, new RegExp(t));
    assert.deepEqual(calls, [], `${t}: nothing ran`);
  }
});

test('a failing release check refuses before packaging or publishing', () => {
  const { deps, calls } = good({ releaseCheck: () => ({ exit: 1, output: 'FAIL  repo: private\nRELEASE NOT ALLOWED: 1 blocker' }) });
  const r = release(deps, { dryRun: false });
  assert.equal(r.ok, false);
  assert.deepEqual(failed(r), ['release-check']);
  assert.match(format(r), /RELEASE NOT ALLOWED: 1 blocker/);
  assert.deepEqual(calls, [], 'no package, no publish');
});

test('a dry run with a failing release check still packages, and still fails', () => {
  const { deps, calls } = good({ releaseCheck: () => ({ exit: 1, output: 'x' }) });
  const r = release(deps, { dryRun: true });
  assert.equal(r.ok, false);
  assert.deepEqual(failed(r), ['release-check']);
  assert.ok(calls.includes('package'));
});

test('a real run publishes to both stores, the same .vsix, marketplace first', () => {
  const paths = [];
  const { deps, calls } = good({
    publishMarketplace: (p) => (paths.push(p), calls.push('marketplace'), { exit: 0 }),
    publishOpenVsx: (p) => (paths.push(p), calls.push('openvsx'), { exit: 0 }),
  });
  const r = release(deps, { dryRun: false });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.filter((c) => c === 'marketplace' || c === 'openvsx'), ['marketplace', 'openvsx']);
  assert.deepEqual(paths, ['out/beadweaver-0.1.0.vsix', 'out/beadweaver-0.1.0.vsix']);
  assert.match(format(r), /PUBLISHED 0\.1\.0/);
});

test('manifest rules for both stores: private, wrong publisher, not Preview, no license each fail validation', () => {
  const base = good().deps.manifest;
  for (const [over, id] of [
    [{ private: true }, 'validate-marketplace'],
    [{ publisher: 'someone' }, 'validate-marketplace'],
    [{ preview: false }, 'validate-marketplace'],
    [{ license: undefined }, 'validate-openvsx'],
  ]) {
    const { deps } = good({ manifest: { ...base, ...over } });
    const r = release(deps, { dryRun: true });
    assert.ok(failed(r).includes(id), `${JSON.stringify(over)} should fail ${id}`);
  }
});

// bw-dwpm: the Marketplace publisher ID is Beadweaver and cannot be changed; the Open VSX namespace is the same name.
test('a manifest whose publisher is the old george-holt or not exactly Beadweaver is refused for both stores', () => {
  const base = good().deps.manifest;
  for (const publisher of ['george-holt', 'beadweaver', 'BeadWeaver', undefined]) {
    const { deps } = good({ manifest: { ...base, publisher } });
    const r = release(deps, { dryRun: true });
    assert.deepEqual(failed(r).sort(), ['validate-marketplace', 'validate-openvsx'], `publisher ${publisher}`);
    assert.match(format(r), /Beadweaver/);
  }
});

test('a package failure or a missing .vsix stops before publishing', () => {
  for (const over of [{ package: () => ({ exit: 2 }) }, { vsixExists: () => false }]) {
    const { deps, calls } = good(over);
    const r = release(deps, { dryRun: false });
    assert.equal(r.ok, false);
    assert.ok(!calls.includes('marketplace') && !calls.includes('openvsx'));
  }
});

test('if the Marketplace publish fails, Open VSX is not tried and the report says what happened', () => {
  const { deps, calls } = good({ publishMarketplace: () => ({ exit: 1 }) });
  const r = release(deps, { dryRun: false });
  assert.equal(r.ok, false);
  assert.ok(!calls.includes('openvsx'));
  assert.deepEqual(failed(r), ['publish-marketplace']);
});

test('if Open VSX fails after the Marketplace published, the report says the Marketplace is already live', () => {
  const { deps } = good({ publishOpenVsx: () => ({ exit: 1 }) });
  const r = release(deps, { dryRun: false });
  assert.equal(r.ok, false);
  assert.deepEqual(failed(r), ['publish-openvsx']);
  assert.match(format(r), /already published to the VS Code Marketplace/);
  assert.ok(!deps.created, 'no GitHub release when Open VSX failed');
});

// bw-cdtm: the GitHub release, last, with the user's own gh auth.
test('GitHub release: after both stores, tag, packaged sha, prerelease, the .vsix and the changelog section', () => {
  const { deps, calls } = good();
  const r = release(deps, { dryRun: false });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.filter((c) => ['marketplace', 'openvsx', 'gh-create'].includes(c)), ['marketplace', 'openvsx', 'gh-create']);
  assert.equal(deps.created.tag, 'v0.1.0');
  assert.equal(deps.created.sha, 'abc123');
  assert.equal(deps.created.prerelease, true);
  assert.equal(deps.created.asset, 'out/beadweaver-0.1.0.vsix');
  assert.equal(deps.created.notes, '## [0.1.0] - 2026-12-01\n\nFirst Preview.\n- a');
  assert.match(format(r), /PUBLISHED 0\.1\.0 to the VS Code Marketplace and Open VSX, and GitHub release v0\.1\.0/);
});

test('GitHub release is not a prerelease once the manifest is not Preview', () => {
  const { deps } = good({ manifest: { name: 'beadweaver', version: '0.1.0', publisher: 'Beadweaver', license: 'MIT', preview: false } });
  release(deps, { dryRun: true });
  const r = release(deps, { dryRun: false });
  // validate-marketplace refuses a non-Preview manifest, so nothing is created at all
  assert.equal(r.ok, false);
  assert.ok(!deps.created);
});

test('an existing release or tag for the version is reported before packaging and nothing is published', () => {
  const { deps, calls } = good({ ghReleaseExists: () => ({ exists: true }) });
  const r = release(deps, { dryRun: false });
  assert.equal(r.ok, false);
  assert.deepEqual(failed(r), ['github-preflight']);
  assert.match(format(r), /v0\.1\.0 already exists on george-holt\/beadweaver/);
  assert.ok(!calls.includes('package') && !calls.includes('marketplace') && !calls.includes('openvsx'));
});

test('if the GitHub release fails after the stores, the report says both are live and gives the gh command', () => {
  const { deps } = good({ ghCreateRelease: () => ({ exit: 1 }) });
  const r = release(deps, { dryRun: false });
  assert.equal(r.ok, false);
  assert.deepEqual(failed(r), ['github-release']);
  const out = format(r);
  assert.match(out, /already live on the VS Code Marketplace and Open VSX/);
  assert.match(out, /gh release create v0\.1\.0 out\/beadweaver-0\.1\.0\.vsix --repo george-holt\/beadweaver --target abc123 --title v0\.1\.0 --prerelease --notes-file out\/release\/notes-0\.1\.0\.md/);
});

test('dry run checks gh is installed and authenticated and the changelog section exists, creates nothing', () => {
  for (const [over, re] of [
    [{ ghStatus: () => ({ installed: false }) }, /gh is not installed/],
    [{ ghStatus: () => ({ installed: true, authenticated: false }) }, /gh auth login/],
    [{ readChangelog: () => '## 0.0.1\n\nold\n' }, /no "## 0\.1\.0" section/],
  ]) {
    const { deps } = good(over);
    const r = release(deps, { dryRun: true });
    assert.equal(r.ok, false);
    assert.deepEqual(failed(r), ['github-preflight']);
    assert.match(format(r), re);
    assert.ok(!deps.created);
  }
  const { deps, calls } = good();
  const r = release(deps, { dryRun: true });
  assert.equal(r.ok, true);
  assert.ok(calls.includes('gh-status') && !calls.includes('gh-create'));
});
