'use strict';

/*
 * The public history (bw-vbsy.7): one command turns a fresh clone of the source repo into the history that is
 * published, the same way every time.
 *
 *   node scripts/public-history.js --source <repo path or url> --out <new dir> --private <private.json> [--report <dir>]
 *
 * It never touches the working repo: `--source` is only cloned (a real clone, `--no-local`, branch `main` only, no
 * tags, so no bead branch and no refs/dolt/data comes along), and everything else happens in `--out`, which must not
 * exist or must be empty. It pushes nowhere. Using git filter-repo it
 *
 *   - removes every media file (png, jpg, gif, webp, wav, mp3, mp4, webm) outside ALLOWED_MEDIA_DIRS, at every point
 *     in history (the media rule, bw-vbsy.4);
 *   - removes the bead store's files (everything under .beads/ except KEEP_BEAD_FILES);
 *   - replaces the user's home path and email in file contents and commit messages, and the email in the author and
 *     committer fields, using the private file;
 *   - leaves everything else.
 *
 * The private file is JSON kept OUTSIDE the repo, because the strings it names are what must not be published:
 *   { "homeUser": "Georg", "emails": ["a@example.com"], "replacementEmail": "noreply@example.com" }
 *
 * Deterministic: filter-repo rewrites with no clock or random input, so two runs from the same starting commit and
 * the same private file give the same commit ids. The run writes, in `--report` (default `<out>.report`):
 *   commit-map.txt  old id, new id, one pair per line (the table bw-vbsy.9 reads)
 *   removed.txt     every path that was in the history and is not in the result
 *   size.txt        pack size and commit count before and after, the 20 largest blobs after
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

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
];

/** Test fixture folders, wherever they are. */
const ALLOWED_MEDIA_ANYWHERE = ['(?:.*/)?fixtures?/'];

/** The only tracked files under .beads/ that stay. */
const KEEP_BEAD_FILES = ['.beads/.gitignore', '.beads/README.md'];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The python regexes (for `--path-regex`) whose matches are removed from every commit. */
function removalRegexes() {
  const allowed = [...ALLOWED_MEDIA_DIRS.map((d) => '^' + escapeRe(d)), ...ALLOWED_MEDIA_ANYWHERE].join('|');
  const media = `^(?!(?:${allowed}))(?i:.*\\.(?:${MEDIA_EXTENSIONS.join('|')}))$`;
  const keep = KEEP_BEAD_FILES.map((f) => escapeRe(f.slice('.beads/'.length))).join('|');
  const beads = `^\\.beads/(?!(?:${keep})$)`;
  return [media, beads];
}

/** Lines for filter-repo's --replace-text/--replace-message, and its --mailmap, from the private settings. */
function privateRules(priv) {
  if (!priv || typeof priv.homeUser !== 'string' || !priv.homeUser) throw new Error('private file: "homeUser" is required');
  if (!Array.isArray(priv.emails) || priv.emails.length === 0) throw new Error('private file: "emails" must list at least one address');
  if (typeof priv.replacementEmail !== 'string' || !priv.replacementEmail) throw new Error('private file: "replacementEmail" is required');
  const user = escapeRe(priv.homeUser);
  // C:\Users\u, c:/Users/u, JSON-escaped C:\\Users\\u, /c/Users/u, /mnt/c/Users/u, /Users/u
  const home = `regex:(?i)(?:/mnt)?(?:[a-z]:|/[a-z])?[\\\\/]+Users[\\\\/]+${user}==>~`;
  const text = [home, ...priv.emails.map((e) => `${e}==>${priv.replacementEmail}`)].join('\n') + '\n';
  const mailmap = priv.emails.map((e) => `<${priv.replacementEmail}> <${e}>`).join('\n') + '\n';
  return { text, mailmap };
}

function run(cwd, cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, ...opts });
  if (r.error) throw new Error(`${cmd} ${args.join(' ')}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ').slice(0, 200)} failed (exit ${r.status}) in ${cwd}\n${r.stderr}`);
  return r.stdout;
}

const git = (cwd, ...args) => run(cwd, 'git', args);

function packKib(cwd) {
  const m = /^size-pack: (\d+)/m.exec(git(cwd, 'count-objects', '-v'));
  return m ? Number(m[1]) : 0;
}

function allPaths(cwd) {
  const out = git(cwd, 'log', '--name-only', '--format=', '--no-renames', 'main');
  return new Set(out.split('\n').filter(Boolean));
}

function largestBlobs(cwd, n) {
  const objs = git(cwd, 'rev-list', '--objects', '--all');
  const sized = run(cwd, 'git', ['cat-file', '--batch-check=%(objecttype) %(objectname) %(objectsize) %(rest)'], { input: objs });
  return sized
    .split('\n')
    .filter((l) => l.startsWith('blob '))
    .map((l) => {
      const [, id, size, ...rest] = l.split(' ');
      return { id, size: Number(size), path: rest.join(' ') };
    })
    .sort((a, b) => b.size - a.size || (a.path < b.path ? -1 : 1))
    .slice(0, n);
}

/** Clones, filters, writes the reports. Returns the facts the reports hold. */
function buildPublicHistory({ source, out, priv, report }) {
  if (!source) throw new Error('--source is required');
  if (!out) throw new Error('--out is required');
  const outDir = path.resolve(out);
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length > 0) throw new Error(`--out ${outDir} exists and is not empty; it must be a new clone`);
  const rules = privateRules(priv);
  const reportDir = path.resolve(report || outDir + '.report');
  fs.mkdirSync(reportDir, { recursive: true });

  git(process.cwd(), 'clone', '--no-local', '--no-tags', '--single-branch', '--branch', 'main', source, outDir);
  git(outDir, 'remote', 'remove', 'origin');
  const before = { commits: Number(git(outDir, 'rev-list', '--count', 'main').trim()), packKib: packKib(outDir), paths: allPaths(outDir) };

  const rulesDir = fs.mkdtempSync(path.join(reportDir, 'rules-'));
  const textFile = path.join(rulesDir, 'replace.txt');
  const mailFile = path.join(rulesDir, 'mailmap.txt');
  fs.writeFileSync(textFile, rules.text);
  fs.writeFileSync(mailFile, rules.mailmap);
  const args = ['filter-repo', '--force', '--refs', 'refs/heads/main', '--invert-paths'];
  for (const re of removalRegexes()) args.push('--path-regex', re);
  args.push('--replace-text', textFile, '--replace-message', textFile, '--mailmap', mailFile);
  git(outDir, ...args);
  fs.rmSync(rulesDir, { recursive: true, force: true }); // the rules name what must not be published

  const after = { commits: Number(git(outDir, 'rev-list', '--count', 'main').trim()), packKib: packKib(outDir), paths: allPaths(outDir) };
  const removed = [...before.paths].filter((p) => !after.paths.has(p)).sort();
  const map = fs.readFileSync(path.join(outDir, '.git', 'filter-repo', 'commit-map'), 'utf8').split('\n').slice(1).filter(Boolean);
  const blobs = largestBlobs(outDir, 20);

  fs.writeFileSync(path.join(reportDir, 'commit-map.txt'), map.join('\n') + '\n');
  fs.writeFileSync(path.join(reportDir, 'removed.txt'), removed.join('\n') + (removed.length ? '\n' : ''));
  const lines = [
    `commits before: ${before.commits}`,
    `commits after:  ${after.commits}`,
    `pack before:    ${before.packKib} KiB`,
    `pack after:     ${after.packKib} KiB`,
    `paths removed:  ${removed.length}`,
    'largest blobs after:',
    ...blobs.map((b) => `  ${String(b.size).padStart(10)}  ${b.path}`),
  ];
  fs.writeFileSync(path.join(reportDir, 'size.txt'), lines.join('\n') + '\n');
  return { outDir, reportDir, before, after, removed, mapped: map.length, blobs };
}

function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error(`usage: public-history.js --source <repo> --out <dir> --private <file> [--report <dir>]`);
    opt[argv[i].slice(2)] = argv[i + 1];
  }
  if (!opt.private) throw new Error('--private <file> is required (JSON with homeUser, emails, replacementEmail)');
  const priv = JSON.parse(fs.readFileSync(opt.private, 'utf8'));
  const r = buildPublicHistory({ source: opt.source, out: opt.out, priv, report: opt.report });
  process.stdout.write(fs.readFileSync(path.join(r.reportDir, 'size.txt'), 'utf8'));
  process.stdout.write(`result: ${r.outDir}\nreports: ${r.reportDir}\n`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
}

module.exports = { buildPublicHistory, removalRegexes, privateRules, ALLOWED_MEDIA_DIRS, KEEP_BEAD_FILES };
