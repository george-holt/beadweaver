#!/usr/bin/env node
'use strict';

/*
 * Takes the old demo evidence out of the tree (bw-vbsy.5) without losing it on this machine. Every tracked file under
 * docs/demos that is not a film source is copied to `.beads/bw-media/<same path under docs/demos>` in the MAIN checkout
 * (the folder bw-vbsy.1 made the home of a bead's demo output), read back and compared by sha256, and only then removed
 * from the tree with `git rm`. Nothing is removed that was not read back first.
 *
 * What stays in docs/demos: the film sources (flagship, flagship-dale, explainer, cold-open: scripts, plans, captions,
 * slides, stills), the two pages at its top and make-tests-pass/script.md. What goes, from the film folders too: the
 * generated narration and video (wav, mp4, webm), which `npm run demo:*` rebuilds.
 *
 *   node scripts/demo/archive-demos.js            copy and read back; prints the plan and the result, changes no tracked file
 *   node scripts/demo/archive-demos.js --remove   the same, then `git rm` exactly the files that were read back
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { BW_MEDIA_DIR, mainCheckout } = require('./media-dir');

const DEMOS = 'docs/demos';
/** Film sources: their text, images and plans stay. */
const FILM_FOLDERS = ['flagship', 'flagship-dale', 'explainer', 'cold-open'];
/** Inputs a test and the capacity demos read, not evidence: kept whole (src/test/suite/dispatch/demoCapacity.test.ts). */
const INPUT_FOLDERS = ['capacity-overrides'];
/** Files directly in docs/demos, and single files inside a folder that otherwise goes. */
const KEEP_FILES = ['README.md', 'narration-directing.md', 'make-tests-pass/script.md'];
/** What a film folder holds that is generated, not a source. */
const GENERATED = /\.(wav|mp4|webm)$/i;

/** Where `rel` (a tracked path under docs/demos, posix) goes: 'keep' or 'archive'. */
function classify(rel) {
  if (KEEP_FILES.includes(rel)) return 'keep';
  const top = rel.split('/')[0];
  if (INPUT_FOLDERS.includes(top)) return 'keep';
  if (FILM_FOLDERS.includes(top)) return GENERATED.test(rel) ? 'archive' : 'keep';
  return 'archive';
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Tracked files under docs/demos in `repo`, relative to docs/demos. */
function trackedDemoFiles(repo) {
  const r = spawnSync('git', ['-C', repo, 'ls-files', '-z', '--', DEMOS], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`git ls-files failed: ${r.stderr}`);
  return r.stdout.split('\0').filter(Boolean).map((f) => f.slice(DEMOS.length + 1));
}

/** Copies `files` (relative to `<repo>/docs/demos`) into `dest`, then reads each copy back and compares it. Throws on any mismatch. */
function copyAndVerify(repo, files, dest) {
  let bytes = 0;
  for (const rel of files) {
    const from = path.join(repo, DEMOS, rel);
    const to = path.join(dest, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  for (const rel of files) {
    const from = path.join(repo, DEMOS, rel);
    const to = path.join(dest, rel);
    if (!fs.existsSync(to)) throw new Error(`read back failed: ${to} is missing`);
    if (sha256(from) !== sha256(to)) throw new Error(`read back failed: ${to} differs from ${from}`);
    bytes += fs.statSync(to).size;
  }
  return { files: files.length, bytes };
}

function main(argv) {
  const remove = argv.includes('--remove');
  const repo = process.cwd();
  const dest = path.join(mainCheckout(repo), ...BW_MEDIA_DIR.split('/'));
  const all = trackedDemoFiles(repo);
  const archive = all.filter((f) => classify(f) === 'archive');
  const keep = all.length - archive.length;
  process.stdout.write(`${all.length} tracked files under ${DEMOS}: ${archive.length} to archive, ${keep} stay\n`);
  const done = copyAndVerify(repo, archive, dest);
  process.stdout.write(`copied to ${dest} and read back: ${done.files} files, ${(done.bytes / 1048576).toFixed(1)} MB, every sha256 equal\n`);
  if (!remove) return;
  for (let i = 0; i < archive.length; i += 200) {
    const r = spawnSync('git', ['-C', repo, 'rm', '-q', '--', ...archive.slice(i, i + 200).map((f) => `${DEMOS}/${f}`)], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git rm failed: ${r.stderr}`);
  }
  process.stdout.write(`removed ${archive.length} files from the tree\n`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
}

module.exports = { classify, copyAndVerify, trackedDemoFiles, FILM_FOLDERS, KEEP_FILES };
