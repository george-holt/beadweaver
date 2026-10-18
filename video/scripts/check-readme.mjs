#!/usr/bin/env node
// Checks video/README.md against reality, so the README can't drift silently
// (bw-vzhd.9 AC1-AC2):
//
//   1. Every `npm run <script>` it mentions exists in video/package.json.
//   2. Every backtick-quoted path under video/ or docs/demos/promo/ it
//      mentions either exists on disk, or is marked "you provide" on the
//      same line (footage, event logs and zoom configs the reader drops in
//      by hand aren't present in a fresh checkout).
//   3. It has a heading for each required topic.
//
// Only backtick-quoted tokens are checked as paths, so prose like "each shot
// lives under docs/demos/promo/<shot>/" (a pattern, not a real path) is left
// alone; a concrete path always goes in backticks.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const videoDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(videoDir, '..');
const readmePath = join(videoDir, 'README.md');

if (!existsSync(readmePath)) {
  console.error(`check-readme: missing ${readmePath}`);
  process.exit(1);
}

const readme = readFileSync(readmePath, 'utf8');
const lines = readme.split('\n');
const errors = [];

// --- 1. npm run <script> -------------------------------------------------

const pkg = JSON.parse(readFileSync(join(videoDir, 'package.json'), 'utf8'));
const scripts = new Set(Object.keys(pkg.scripts ?? {}));

const scriptPattern = /npm run ([\w:-]+)/g;
for (const match of readme.matchAll(scriptPattern)) {
  const name = match[1];
  if (!scripts.has(name)) {
    errors.push(`"npm run ${name}" is mentioned but there is no "${name}" script in video/package.json`);
  }
}

// --- 2. backtick-quoted paths under video/ or docs/demos/promo/ ----------

const PATH_PREFIXES = ['video/', 'docs/demos/promo/'];
// Concrete path characters only: no placeholders (<shot>), globs (*), or
// spaces, which mark the mention as a pattern rather than a real path.
const CONCRETE_PATH = /^[\w./-]+$/;

lines.forEach((line, index) => {
  const lineNumber = index + 1;
  const backtickPattern = /`([^`]+)`/g;
  for (const match of line.matchAll(backtickPattern)) {
    const token = match[1];
    if (!PATH_PREFIXES.some((prefix) => token.startsWith(prefix))) continue;
    if (!CONCRETE_PATH.test(token)) continue; // a pattern, e.g. docs/demos/promo/shot<N>/

    const relPath = token.replace(/\/$/, '');
    const onDisk = existsSync(join(repoRoot, relPath));
    const markedProvided = /you provide/i.test(line);
    if (!onDisk && !markedProvided) {
      errors.push(`line ${lineNumber}: \`${token}\` does not exist and is not marked "you provide"`);
    }
  }
});

// --- 3. required sections -------------------------------------------------

const REQUIRED_SECTIONS = [
  { label: 'setup', pattern: /^#+.*setup/im },
  { label: 'adding a shot', pattern: /^#+.*adding a shot/im },
  { label: 'events.json', pattern: /^#+.*events\.json/im },
  { label: 'zoom.json', pattern: /^#+.*zoom\.json/im },
  { label: 'speed-ups', pattern: /^#+.*speed-ups/im },
  { label: 'music', pattern: /^#+.*music/im },
  { label: 'preview', pattern: /^#+.*preview/im },
  { label: 'render targets', pattern: /^#+.*render targets/im },
  { label: 'troubleshooting', pattern: /^#+.*troubleshooting/im },
];

for (const section of REQUIRED_SECTIONS) {
  if (!section.pattern.test(readme)) {
    errors.push(`missing a heading for "${section.label}"`);
  }
}

// --- report ----------------------------------------------------------------

if (errors.length > 0) {
  console.error(`check-readme: ${errors.length} problem(s) in video/README.md`);
  for (const error of errors) {
    console.error(`  - ${error}`);
  }
  process.exit(1);
}

console.log('check-readme: OK');
