#!/usr/bin/env node
'use strict';
/**
 * Checks every relative markdown link under docs/ resolves: the target file exists, and if the
 * link has a #anchor, some heading in the target file slugs to it (GitHub's algorithm: lowercase,
 * strip anything not alnum/space/hyphen/underscore, each space -> a hyphen; a repeated slug gets -1, -2, ...).
 * Skips http(s) links, mailto:, and bare "#anchor" same-file links (not requested, cheap to add later).
 *
 *   node scripts/check-doc-links.js [dir]   (default dir: docs)
 *
 * Exits non-zero and prints one line per broken link if any are found.
 */
const fs = require('fs');
const path = require('path');

const root = process.argv[2] || 'docs';

function listMarkdown(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listMarkdown(p));
    else if (e.isFile() && /\.md$/i.test(e.name)) out.push(p);
  }
  return out;
}

function slugify(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s/g, '-');
}

/** Every heading's slug in `content`, deduped per GitHub's -1/-2 suffix rule. */
function headingSlugs(content) {
  const seen = new Map();
  const slugs = new Set();
  for (const line of content.split('\n')) {
    const m = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const base = slugify(m[1]);
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    slugs.add(n === 0 ? base : `${base}-${n}`);
  }
  return slugs;
}

const LINK = /\]\(([^)]+)\)/g;

// docs/decisions/archive/ is read-only history (the kit's decisions.archive guard refuses edits), so a link there that
// rots when its target is later removed cannot be fixed: it is printed as a warning, not counted (bw-qtsp).
const ARCHIVE = path.resolve(root, 'decisions', 'archive') + path.sep;

function main() {
  const files = listMarkdown(root);
  const slugCache = new Map(); // resolved file path -> Set<slug>
  const all = [];

  for (const file of files) {
    const broken = [];
    const content = fs.readFileSync(file, 'utf8');
    let m;
    while ((m = LINK.exec(content))) {
      let target = m[1].trim();
      if (/^(https?:|mailto:)/i.test(target)) continue;
      if (target.startsWith('#')) continue; // same-file anchor, not checked here
      const [targetPath, anchor] = target.split('#');
      if (!targetPath) continue;
      const resolved = path.resolve(path.dirname(file), targetPath);
      if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
        broken.push(`${file}: -> ${target} (file not found: ${resolved})`);
        continue;
      }
      if (!anchor) continue;
      // A #L<N> anchor on a non-.md file is GitHub's line-number permalink, not a heading slug --
      // the file existing is all that's checkable here.
      if (/^L\d+(-L\d+)?$/.test(anchor) && !/\.md$/i.test(resolved)) continue;
      if (!slugCache.has(resolved)) slugCache.set(resolved, headingSlugs(fs.readFileSync(resolved, 'utf8')));
      if (!slugCache.get(resolved).has(anchor)) {
        broken.push(`${file}: -> ${target} (no heading slugs to #${anchor} in ${resolved})`);
      }
    }
    if (path.resolve(file).startsWith(ARCHIVE)) for (const b of broken) console.log(`warning (read-only archive): ${b}`);
    else all.push(...broken);
  }

  const broken = all;
  if (broken.length > 0) {
    for (const b of broken) console.log(b);
    console.log(`\n${broken.length} broken link(s) across ${files.length} files under ${root}/`);
    process.exit(1);
  }
  console.log(`0 broken links across ${files.length} files under ${root}/`);
}

main();
