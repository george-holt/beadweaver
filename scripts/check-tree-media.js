#!/usr/bin/env node
'use strict';

/*
 * The repo's tree holds only the media its pages and tests use (bw-vbsy.5). Two checks over `git ls-files`:
 *
 *   stray media   a tracked image, audio or video file that is neither in an allowed folder nor named by any tracked
 *                 text file (a page, a test, a script, a manifest). Printed one per line.
 *   dead images   a markdown or html link to an image, audio or video file that is not a tracked file.
 *
 *   node scripts/check-tree-media.js [repo]    prints "none" for each check that finds nothing; exit 1 if either lists a file
 *
 * Allowed folders hold media by design: the film sources, the keyboard samples the make-tests-pass take mixes in, the logo
 * sources, test fixtures. Everything else must be shown or read by something, or it does not belong in a public tree.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const MEDIA = /\.(png|jpe?g|gif|webp|svg|ico|mp4|webm|mov|avi|wav|mp3|ogg|m4a|flac)$/i;
const TEXT = /\.(md|ts|tsx|js|mjs|cjs|json|jsonc|html|css|ya?ml|txt|sh|ps1|jsonl)$/i;

/** Folders whose media is kept whether or not a page names it, posix, relative to the repo root. */
const ALLOWED_FOLDERS = [
  'docs/demos/flagship',
  'docs/demos/flagship-dale',
  'docs/demos/explainer',
  'docs/demos/cold-open',
  'scripts/demo/make-tests-pass/samples',
  'scripts/demo/shared',
  'docs/design/source/logo',
  'docs/images',
  'resources',
  'src/test/fixtures',
  'video/fixtures',
];

const MEDIA_PATH = /[A-Za-z0-9_@.%/\\ -]*[A-Za-z0-9_@%-]\.(?:png|jpe?g|gif|webp|svg|ico|mp4|webm|mov|avi|wav|mp3|ogg|m4a|flac)\b/gi;
// ![alt](target), [text](target), <img src="target">, <source src=...>, <video src=...>
const LINK_TARGET = /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|<(?:img|source|video|audio)\b[^>]*?\bsrc=["']([^"']+)["']/gi;

/**
 * Pages whose image links `vsce package --readme-path` resolves from the repo root, not from the page's own folder
 * (bw-phvr): the Marketplace README is written `docs/images/...` so the packaged copy gets
 * `github.com/<repo>/raw/HEAD/docs/images/...` URLs that load. Every other page's links resolve relative to the page, as GitHub renders them.
 */
const ROOT_RELATIVE_PAGES = new Set(['docs/marketplace/README.md']);

const inFolder = (file, folder) => file.startsWith(`${folder}/`);

/** Every candidate path `ref`, written in text file `from`, could name: relative to that file, or to the repo root. */
function candidates(from, ref) {
  const clean = ref.replace(/\\/g, '/').replace(/^\.\//, '');
  return [path.posix.normalize(path.posix.join(path.posix.dirname(from), clean)), path.posix.normalize(clean)];
}

/**
 * @param files tracked paths (posix, relative to the repo root)
 * @param read  (path) => text of a tracked file, or '' when unreadable
 * @returns {{stray: string[], dead: {file: string, link: string}[]}}
 */
function check(files, read) {
  const tracked = new Set(files);
  const media = files.filter((f) => MEDIA.test(f));
  const named = new Set();
  const dead = [];
  for (const f of files) {
    if (!TEXT.test(f)) continue;
    const text = read(f);
    if (!text) continue;
    for (const m of text.matchAll(MEDIA_PATH)) {
      for (const c of candidates(f, m[0])) if (tracked.has(c) && c !== f) named.add(c);
    }
    if (!/\.(md|html)$/i.test(f)) continue;
    for (const m of text.matchAll(LINK_TARGET)) {
      const target = (m[1] || m[2]).split('#')[0].split('?')[0];
      if (!MEDIA.test(target) || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) continue;
      let decoded = target;
      try {
        decoded = decodeURIComponent(target);
      } catch {
        /* keep the raw text */
      }
      const path1 = path.posix.normalize(path.posix.join(path.posix.dirname(f), decoded));
      const path2 = decoded.startsWith('/') ? decoded.slice(1) : null;
      const path3 = ROOT_RELATIVE_PAGES.has(f) ? path.posix.normalize(decoded) : null;
      if (!tracked.has(path1) && !(path2 && tracked.has(path2)) && !(path3 && tracked.has(path3))) dead.push({ file: f, link: target });
    }
  }
  const stray = media.filter((f) => !ALLOWED_FOLDERS.some((d) => inFolder(f, d)) && !named.has(f));
  return { stray, dead };
}

function trackedFiles(repo) {
  const r = spawnSync('git', ['-C', repo, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`git ls-files failed in ${repo}: ${r.stderr}`);
  return r.stdout.split('\0').filter(Boolean);
}

function main(argv) {
  const repo = path.resolve(argv[0] || process.cwd());
  const read = (f) => {
    try {
      return fs.readFileSync(path.join(repo, f), 'utf8');
    } catch {
      return '';
    }
  };
  const { stray, dead } = check(trackedFiles(repo), read);
  process.stdout.write('tracked media outside the allowed folders and named by no page or test:\n');
  process.stdout.write(stray.length ? stray.map((f) => `  ${f}\n`).join('') : '  none\n');
  process.stdout.write('dead image, audio or video links in pages:\n');
  process.stdout.write(dead.length ? dead.map((d) => `  ${d.file}: ${d.link}\n`).join('') : '  none\n');
  process.exit(stray.length || dead.length ? 1 : 0);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { check, trackedFiles, ALLOWED_FOLDERS };
