'use strict';

// bw-egej.13: the trial kit is the .vsix plus the rendered listing page, in one folder; nothing is sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildKit, renderListing, localImages, imageName, format } = require('./trial-kit.js');

const MD = [
  '<!-- a comment that must not render -->',
  '# Beadweaver',
  '![banner](docs/images/beadweaver-banner.jpg)',
  '![hero](docs/images/marketplace/hero.gif)',
  '![remote](https://example.com/x.png)',
  '<img src="docs/images/marketplace/sidebar.png" alt="s">',
].join('\n');

/** In-memory deps; `files` is every path that exists, `written`/`copied` record effects. */
function fake(over = {}) {
  const files = new Set([
    'C:/r/out/release/bw-0.1.0.vsix',
    'C:/r/docs/images/beadweaver-banner.jpg',
    'C:/r/docs/images/marketplace/hero.gif',
    'C:/r/docs/images/marketplace/sidebar.png',
  ]);
  const rec = { packaged: [], reset: [], copied: [], written: {} };
  const deps = {
    manifest: { name: 'bw', version: '0.1.0' },
    outDir: 'C:/r/out/trial-kit',
    packagedVsix: 'C:/r/out/release/bw-0.1.0.vsix',
    readListing: () => MD,
    render: (md) => `<p>${md}</p>`,
    resolve: (src) => `C:/r/${src}`,
    exists: (p) => files.has(p.replace(/\\/g, '/')),
    package: (out) => (rec.packaged.push(out), { exit: 0 }),
    resetOut: (d) => rec.reset.push(d),
    copyFile: (from, to) => rec.copied.push([from, to.replace(/\\/g, '/')]),
    writeFile: (to, text) => (rec.written[to.replace(/\\/g, '/')] = text),
    ...over,
  };
  return { deps, rec, files };
}

test('builds the kit: the .vsix, listing.html and every listing image in one folder', () => {
  const { deps, rec } = fake();
  const r = buildKit(deps, { pack: true });
  assert.equal(r.ok, true);
  assert.deepEqual(rec.packaged, ['C:/r/out/release/bw-0.1.0.vsix']);
  const dests = rec.copied.map(([, to]) => to);
  assert.deepEqual(dests, [
    'C:/r/out/trial-kit/bw-0.1.0.vsix',
    'C:/r/out/trial-kit/images/beadweaver-banner.jpg',
    'C:/r/out/trial-kit/images/marketplace/hero.gif',
    'C:/r/out/trial-kit/images/marketplace/sidebar.png',
  ]);
  assert.ok(rec.written['C:/r/out/trial-kit/listing.html']);
  assert.match(format(r), /TRIAL KIT READY.*\n.*trial_result=reached-merged-bead/);
});

test('the rendered page points at the copied images, drops comments, keeps remote images', () => {
  const html = renderListing(MD, (md) => md, { version: '0.1.0' });
  assert.match(html, /<title>Beadweaver 0\.1\.0: the listing<\/title>/);
  assert.doesNotMatch(html, /must not render/);
  assert.match(html, /\]\(images\/beadweaver-banner\.jpg\)/);
  assert.match(html, /src="images\/marketplace\/sidebar\.png"/);
  assert.match(html, /https:\/\/example\.com\/x\.png/);
  assert.doesNotMatch(html, /docs\/images/);
});

test('local images exclude remote and anchor links; names map under images/', () => {
  assert.deepEqual(localImages(MD), ['docs/images/beadweaver-banner.jpg', 'docs/images/marketplace/hero.gif', 'docs/images/marketplace/sidebar.png']);
  assert.equal(imageName('docs/images/marketplace/hero.gif'), 'images/marketplace/hero.gif');
  assert.equal(imageName('./pics/a.png'), 'images/a.png');
});

test('packaging failure builds nothing', () => {
  const { deps, rec } = fake({ package: () => ({ exit: 2 }) });
  const r = buildKit(deps, { pack: true });
  assert.equal(r.ok, false);
  assert.match(format(r), /packaging exited 2/);
  assert.deepEqual(rec.reset, []);
  assert.deepEqual(rec.copied, []);
});

test('a listing image that does not exist is named and nothing is written', () => {
  const { deps, rec, files } = fake();
  files.delete('C:/r/docs/images/marketplace/hero.gif');
  const r = buildKit(deps, { pack: true });
  assert.equal(r.ok, false);
  assert.match(format(r), /missing: docs\/images\/marketplace\/hero\.gif/);
  assert.deepEqual(rec.reset, []);
});

test('--no-pack needs an existing .vsix and does not package', () => {
  const { deps, rec, files } = fake();
  const ok = buildKit(deps, { pack: false });
  assert.equal(ok.ok, true);
  assert.deepEqual(rec.packaged, []);
  files.delete('C:/r/out/release/bw-0.1.0.vsix');
  const bad = buildKit(deps, { pack: false });
  assert.equal(bad.ok, false);
  assert.match(format(bad), /does not exist/);
});

test('the real renderer turns the real listing into a page with its images (no packaging)', () => {
  const fs = require('node:fs');
  const { marked } = require('marked');
  const md = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'marketplace', 'README.md'), 'utf8');
  const html = renderListing(md, (m) => marked.parse(m, { gfm: true }), { version: '9.9.9' });
  assert.match(html, /<h1|<h2/);
  assert.match(html, /<img [^>]*src="images\//);
  for (const src of localImages(md)) assert.ok(fs.existsSync(path.join(__dirname, '..', '..', src)), src);
});
