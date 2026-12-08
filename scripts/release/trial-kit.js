#!/usr/bin/env node
'use strict';

/*
 * The outside-trial kit (bw-egej.13; docs/design/release.md).
 *
 *   npm run trial:kit              build out/trial-kit/: the packaged .vsix and the listing page, rendered
 *   npm run trial:kit -- --no-pack render the page and copy an existing .vsix only (no packaging)
 *
 * The folder holds exactly what the tester gets while the repo is private: `beadweaver-<version>.vsix` and
 * `listing.html` (docs/marketplace/README.md rendered, its images copied beside it under `images/`). The page is
 * what the Marketplace would show, so the tester works from the listing alone. Choosing the tester, sending the
 * folder and recording the outcome (`bd update bw-egej.13 --set-metadata trial_result=reached-merged-bead`, which
 * the release check reads) are the user's steps; nothing here sends anything.
 * Every outside effect goes through `deps` so the unit tests package nothing.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LISTING_SOURCE = path.join('docs', 'marketplace', 'README.md');

/** Local image paths in the listing, as written in the markdown (`![alt](docs/images/x.png)` and `<img src=...>`). */
function localImages(markdown) {
  const found = new Set();
  for (const m of markdown.matchAll(/!\[[^\]]*\]\(([^)\s]+)[^)]*\)/g)) found.add(m[1]);
  for (const m of markdown.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)) found.add(m[1]);
  return [...found].filter((p) => !/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(p));
}

/** The folder-relative name an image is served under: `images/<its path under docs/images, or its basename>`. */
function imageName(src) {
  const norm = src.replace(/\\/g, '/').replace(/^\.\//, '');
  const rest = norm.startsWith('docs/images/') ? norm.slice('docs/images/'.length) : path.posix.basename(norm);
  return `images/${rest}`;
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Render the listing markdown to one standalone page. `render` is marked's parse; images point at the copies. */
function renderListing(markdown, render, { version }) {
  let md = markdown.replace(/<!--[\s\S]*?-->/g, '');
  for (const src of localImages(markdown)) md = md.split(src).join(imageName(src));
  const body = render(md);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Beadweaver ${escapeHtml(version)}: the listing</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { font: 16px/1.55 system-ui, sans-serif; max-width: 52rem; margin: 2rem auto; padding: 0 1rem; color: #1f2328; }
  img { max-width: 100%; height: auto; }
  pre, code { background: #f2f4f6; border-radius: 4px; }
  pre { padding: .75rem; overflow-x: auto; }
  code { padding: .1rem .3rem; }
  table { border-collapse: collapse; }
  th, td { border: 1px solid #d0d7de; padding: .3rem .6rem; }
  blockquote { margin-left: 0; padding-left: 1rem; border-left: 4px solid #d0d7de; color: #57606a; }
</style>
</head>
<body>
${body}
</body>
</html>
`;
}

const step = (id, label, pass, reason) => ({ id, label, pass, reason });

function buildKit(deps, { pack }) {
  const steps = [];
  const refuse = () => ({ ok: false, steps });
  const { manifest } = deps;
  const vsixName = `${manifest.name}-${manifest.version}.vsix`;
  const vsixOut = path.join(deps.outDir, vsixName);

  if (pack) {
    const p = deps.package(deps.packagedVsix);
    const built = p.exit === 0 && deps.exists(deps.packagedVsix);
    steps.push(step('package', 'package the .vsix', built, built ? deps.packagedVsix : p.exit !== 0 ? `packaging exited ${p.exit}` : `${deps.packagedVsix} was not produced`));
    if (!built) return refuse();
  } else if (!deps.exists(deps.packagedVsix)) {
    steps.push(step('package', 'use the existing .vsix', false, `${deps.packagedVsix} does not exist: run without --no-pack`));
    return refuse();
  }

  const markdown = deps.readListing();
  const images = [...new Set(localImages(markdown))];
  const missing = images.filter((src) => !deps.exists(deps.resolve(src)));
  if (missing.length) {
    steps.push(step('images', 'listing images', false, `missing: ${missing.join(', ')}`));
    return refuse();
  }

  deps.resetOut(deps.outDir);
  deps.copyFile(deps.packagedVsix, vsixOut);
  for (const src of images) deps.copyFile(deps.resolve(src), path.join(deps.outDir, imageName(src)));
  deps.writeFile(path.join(deps.outDir, 'listing.html'), renderListing(markdown, deps.render, { version: manifest.version }));
  steps.push(step('kit', 'build the kit', true, `${deps.outDir}: ${vsixName}, listing.html, ${images.length} image${images.length === 1 ? '' : 's'}`));
  return { ok: true, steps, vsix: vsixOut };
}

function format(r) {
  const out = r.steps.map((s) => `${s.pass ? 'PASS' : 'FAIL'}  ${s.label}: ${s.reason}`);
  if (r.ok) {
    out.push('TRIAL KIT READY: send the whole folder to one outside person. Then record what happened on bw-egej.13:');
    out.push('  bd update bw-egej.13 --set-metadata trial_result=reached-merged-bead   (or a note of where they stopped)');
  } else out.push('TRIAL KIT NOT BUILT');
  return out.join('\n');
}

function realDeps() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const outDir = path.join(ROOT, 'out', 'trial-kit');
  const packagedVsix = path.join(ROOT, 'out', 'release', `${manifest.name}-${manifest.version}.vsix`);
  const { marked } = require('marked');
  return {
    manifest,
    outDir,
    packagedVsix,
    readListing: () => fs.readFileSync(path.join(ROOT, LISTING_SOURCE), 'utf8'),
    render: (md) => marked.parse(md, { gfm: true }),
    resolve: (src) => path.join(ROOT, src),
    exists: (p) => fs.existsSync(p),
    package: (out) => {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      // npm is a .cmd shim on Windows; every argument is a fixed literal or a path built above
      return { exit: spawnSync('npm', ['run', 'package', '--', '--out', out], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' }).status ?? 1 };
    },
    resetOut: (dir) => {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
    },
    copyFile: (from, to) => {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    },
    writeFile: (to, text) => fs.writeFileSync(to, text),
  };
}

if (require.main === module) {
  const r = buildKit(realDeps(), { pack: !process.argv.includes('--no-pack') });
  console.log(format(r));
  process.exit(r.ok ? 0 : 1);
}

module.exports = { buildKit, renderListing, localImages, imageName, format, realDeps };
