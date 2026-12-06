'use strict';

// bw-egej.1: CHANGELOG.md has an entry for the version in package.json, that version is a Preview (below 1.0.0),
// and the package allowlist ships the file so the Marketplace can show its Changelog tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runChecks } = require('./check.js');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const version = JSON.parse(read('package.json')).version;

test('CHANGELOG.md has an entry for the version in package.json', () => {
  const esc = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(read('CHANGELOG.md'), new RegExp(`^##\\s+\\[?v?${esc}\\]?(\\s|$)`, 'm'));
});

test('the version is below 1.0.0 (Preview), and the changelog says so', () => {
  assert.ok(Number(version.split('.')[0]) < 1, `${version} is not below 1.0.0`);
  assert.match(read('CHANGELOG.md'), /Preview/);
  assert.match(read('CHANGELOG.md'), /0\.x/);
});

test('the release check accepts this changelog for this version', () => {
  const r = runChecks({
    version,
    beadStatus: () => undefined,
    beadMetadata: () => undefined,
    readBreaches: () => undefined,
    readCleanInstall: () => undefined,
    repoVisibility: () => undefined,
    readChangelog: () => read('CHANGELOG.md'),
    network: () => ({ ran: false }),
  });
  assert.equal(r.results.find((x) => x.id === 'changelog').pass, true);
});

test('.vscodeignore lets CHANGELOG.md into the package', () => {
  assert.match(read('.vscodeignore'), /^!CHANGELOG\.md$/m);
});
