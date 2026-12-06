'use strict';

/*
 * The media rule (bw-vbsy.4): only images a page displays, files a test reads, and the film sources are committed.
 * One list, read by the two things that enforce it: scripts/public-history.js (removes media outside it from the
 * published history) and src/dispatch/mediaRule.ts (verify sends back a bead branch that adds media outside it).
 * Dependency-free so both can require it.
 */

const MEDIA_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'wav', 'mp3', 'mp4', 'webm'];

/** Where committed media may live: images pages display, files tests read, and the film sources. Prefixes of a path. */
const ALLOWED_MEDIA_DIRS = [
  'docs/images/',
  'docs/design/',
  'resources/',
  'media/',
  'docs/demos/flagship/',
  'docs/demos/flagship-dale/',
  'docs/demos/explainer/',
  'docs/demos/cold-open/',
  // files the demo scripts' tests read; the rehearsal (bw-vbsy.13) found the rewrite dropped them and `npm test` failed in the clone
  'scripts/demo/make-tests-pass/samples/',
  'scripts/demo/dale/toast.png',
];

/** Test fixture folders, wherever they are (a regex source, matched from the start of the path). */
const ALLOWED_MEDIA_ANYWHERE = ['(?:.*/)?fixtures?/'];

const normalize = (p) => String(p).replace(/\\/g, '/').replace(/^\.\//, '');

/** Is `p` a media file by extension (case-insensitive)? */
function isMedia(p) {
  return new RegExp(`\\.(?:${MEDIA_EXTENSIONS.join('|')})$`, 'i').test(p);
}

/**
 * The paths in `paths` that are media outside every allowed folder: the built-in list, `extraDirs` (the project's own
 * `mediaFolders` setting, each a repo-relative folder), and fixture folders.
 */
function misplacedMedia(paths, extraDirs = []) {
  const dirs = [...ALLOWED_MEDIA_DIRS, ...extraDirs.map((d) => `${normalize(d).replace(/\/+$/, '')}/`).filter((d) => d !== '/')];
  const anywhere = ALLOWED_MEDIA_ANYWHERE.map((s) => new RegExp(`^${s}`));
  return paths.map(normalize).filter((p) => isMedia(p) && !dirs.some((d) => p.startsWith(d)) && !anywhere.some((r) => r.test(p)));
}

module.exports = { MEDIA_EXTENSIONS, ALLOWED_MEDIA_DIRS, ALLOWED_MEDIA_ANYWHERE, isMedia, misplacedMedia };
