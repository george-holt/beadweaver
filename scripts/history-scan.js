'use strict';

/*
 * The history scan (bw-vbsy.8): looks for secrets and personal details in EVERY commit of a history before it is made
 * public, because once it is public it cannot be taken back.
 *
 *   node scripts/history-scan.js --repo <dir> --private <private.json> [--ref main] [--decisions <file>] [--report <dir>]
 *
 * Scanner: this file's own rule set (SECRET_RULES below), not gitleaks, which is not installed on the machines that do
 * the cut. The rules are the well-known token shapes (the same ones gitleaks and trufflehog ship), the rule set is the
 * pin (it changes only by editing this file), and the scan needs nothing installed beyond git and node.
 *
 * What it reads, across all commits reachable from `--ref`: every blob that ever existed (text only, up to 2 MB, so a
 * secret that a later commit deleted is still found), every path, and every commit message and author/committer
 * name and email. The personal rules use the same private file as public-history.js (`homeUser`, `emails`, and an
 * optional `machineNames`), kept outside the repo.
 *
 * Output (`--report`, default none): findings.json, one finding per distinct string (a stable id, so a decision
 * survives a re-scan), each with where it occurs, plus the committed images listed for a check by eye. A secret is
 * written only in part, so the findings file is itself safe to keep.
 *
 * A finding is DECIDED only by a decision `{ "id", "decision": "accepted", "reason": "<the user's reason>" }` in the
 * decisions file. A `fixed-by-rewrite` decision does not decide it: the finding is still in the history being scanned,
 * so the rewrite did not fix it. public-cut.js refuses while anything is undecided.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const MAX_BLOB_BYTES = 2 * 1024 * 1024;
const MAX_OCCURRENCES = 20;
const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg|mp4|webm|mp3|wav)$/i;
const RASTER_AND_MEDIA_RE = /\.(png|jpe?g|gif|webp|bmp|ico|mp4|webm|mp3|wav)$/i;

/** Token shapes. `entropy` makes a rule fire only on a value that looks random, to leave placeholders alone. */
const SECRET_RULES = [
  { rule: 'private-key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g },
  { rule: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { rule: 'github-token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{50,255})\b/g },
  { rule: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { rule: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/g },
  { rule: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { rule: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { rule: 'stripe-key', re: /\b[sr]k_live_[0-9A-Za-z]{20,}\b/g },
  { rule: 'npm-token', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { rule: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { rule: 'url-credentials', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]{1,64}:[^\s/@'"]{4,64}@[^\s/'"]+/gi, skip: (m) => /^[a-z]+:\/\/(?:user|username|name|foo|x):(?:pass|password|secret|x)@/i.test(m) },
  {
    rule: 'secret-assignment',
    re: /\b(?:api[_-]?key|secret|token|passw(?:or)?d|auth)[A-Za-z0-9_]*["']?\s*[:=]\s*["']([A-Za-z0-9+/=_.-]{16,})["']/gi,
    group: 1,
    entropy: 3.5,
  },
];

function entropy(s) {
  const counts = new Map();
  for (const c of s) counts.set(c, (counts.get(c) || 0) + 1);
  let h = 0;
  for (const n of counts.values()) h -= (n / s.length) * Math.log2(n / s.length);
  return h;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The personal-detail rules, built from the private file. */
function personalRules(priv) {
  if (!priv || typeof priv.homeUser !== 'string' || !priv.homeUser) throw new Error('private file: "homeUser" is required');
  if (!Array.isArray(priv.emails) || priv.emails.length === 0) throw new Error('private file: "emails" must list at least one address');
  const rules = [
    { rule: 'home-path', re: new RegExp(`(?:/mnt)?(?:[a-z]:|/[a-z])?[\\\\/]+Users[\\\\/]+${escapeRe(priv.homeUser)}(?![A-Za-z0-9])`, 'gi') },
    ...priv.emails.map((e) => ({ rule: 'email', re: new RegExp(escapeRe(e), 'gi') })),
  ];
  for (const n of priv.machineNames || []) rules.push({ rule: 'machine-name', re: new RegExp(`(?<![A-Za-z0-9])${escapeRe(n)}(?![A-Za-z0-9])`, 'gi') });
  return rules;
}

/** Every match of every rule in `text`: [{rule, match, index}]. */
function matches(text, rules) {
  const out = [];
  for (const r of rules) {
    r.re.lastIndex = 0;
    let m;
    while ((m = r.re.exec(text))) {
      if (m[0] === '') {
        r.re.lastIndex++;
        continue;
      }
      const value = r.group ? m[r.group] : m[0];
      if (r.entropy && entropy(value) < r.entropy) continue;
      if (r.skip && r.skip(value)) continue;
      out.push({ rule: r.rule, match: value, index: m.index + (r.group ? m[0].indexOf(value) : 0) });
    }
  }
  return out;
}

const SECRET_NAMES = new Set(SECRET_RULES.map((r) => r.rule));

function preview(rule, match) {
  if (!SECRET_NAMES.has(rule) || rule === 'private-key') return match;
  return `${match.slice(0, 4)}…(${match.length} chars)`;
}

function git(cwd, args, input) {
  const r = spawnSync('git', args, { cwd, encoding: input === undefined ? 'utf8' : null, input, maxBuffer: 1024 * 1024 * 1024 });
  if (r.error) throw new Error(`git ${args.join(' ')}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`git ${args.join(' ').slice(0, 200)} failed (exit ${r.status}) in ${cwd}\n${r.stderr}`);
  return r.stdout;
}

/** Reads many blobs with one `cat-file --batch`; returns Map id -> Buffer (only ones within the size limit). */
function readBlobs(cwd, ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 2000) {
    const chunk = ids.slice(i, i + 2000);
    const buf = git(cwd, ['cat-file', '--batch'], chunk.join('\n') + '\n');
    let pos = 0;
    for (const id of chunk) {
      const nl = buf.indexOf(10, pos);
      const [, , size] = buf.toString('utf8', pos, nl).split(' ');
      const n = Number(size);
      if (n <= MAX_BLOB_BYTES) out.set(id, buf.subarray(nl + 1, nl + 1 + n));
      pos = nl + 1 + n + 1;
    }
  }
  return out;
}

function isText(buf) {
  return !buf.subarray(0, 8000).includes(0);
}

function lineOf(text, index) {
  let n = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) n++;
  return n;
}

function scanHistory({ repo, priv, ref = 'main' }) {
  if (!repo) throw new Error('--repo is required');
  const rules = [...SECRET_RULES, ...personalRules(priv)];
  const found = new Map(); // id -> finding
  const add = (rule, match, occ) => {
    const id = crypto.createHash('sha256').update(`${rule}\0${match}`).digest('hex').slice(0, 12);
    let f = found.get(id);
    if (!f) found.set(id, (f = { id, rule, kind: SECRET_NAMES.has(rule) ? 'secret' : 'personal', preview: preview(rule, match), count: 0, occurrences: [] }));
    f.count++;
    if (f.occurrences.length < MAX_OCCURRENCES) f.occurrences.push(occ);
  };

  // commit messages and author/committer fields
  const log = git(repo, ['log', '--format=%H%x1f%an%x1f%ae%x1f%cn%x1f%ce%x1f%B%x1e', ref]);
  let commits = 0;
  for (const rec of log.split('\x1e')) {
    if (!rec.trim()) continue;
    commits++;
    const [commit, an, ae, cn, ce, body] = rec.trim().split('\x1f');
    for (const [where, text] of [['commit message', body || ''], ['author', `${an} <${ae}>`], ['committer', `${cn} <${ce}>`]]) {
      for (const m of matches(text, rules)) add(m.rule, m.match, { commit, where, path: null, line: where === 'commit message' ? lineOf(text, m.index) : null });
    }
  }

  // which commit first brought each blob in
  const firstCommit = new Map();
  const rawLog = git(repo, ['log', '--raw', '--no-abbrev', '-r', '--no-renames', '--format=%x01%H', ref]);
  let cur = null;
  for (const line of rawLog.split('\n')) {
    if (line.startsWith('\x01')) cur = line.slice(1);
    else if (line.startsWith(':')) {
      const [meta] = line.split('\t');
      const newId = meta.split(' ')[3];
      if (newId && !/^0+$/.test(newId) && !firstCommit.has(newId)) firstCommit.set(newId, cur);
    }
  }

  // every path and blob ever in the history
  const objects = git(repo, ['rev-list', '--objects', ref]).split('\n');
  const blobPaths = new Map();
  const treePaths = new Set();
  const sizeInput = objects.filter(Boolean).map((l) => l.split(' ')[0]).join('\n') + '\n';
  const types = git(repo, ['cat-file', '--batch-check=%(objecttype) %(objectname) %(objectsize)'], sizeInput).toString().split('\n').filter(Boolean);
  const typeOf = new Map(types.map((t) => [t.split(' ')[1], t.split(' ')[0]]));
  for (const line of objects) {
    if (!line) continue;
    const sp = line.indexOf(' ');
    if (sp === -1) continue;
    const id = line.slice(0, sp);
    const p = line.slice(sp + 1);
    if (typeOf.get(id) === 'blob') {
      if (!blobPaths.has(id)) blobPaths.set(id, p);
    }
    treePaths.add(p);
  }
  for (const p of treePaths) {
    for (const m of matches(p, rules)) add(m.rule, m.match, { commit: null, where: 'file name', path: p, line: null });
  }

  const images = [];
  const textIds = [];
  for (const [id, p] of blobPaths) {
    if (IMAGE_RE.test(p)) images.push({ path: p, blob: id, commit: firstCommit.get(id) || null });
    if (!RASTER_AND_MEDIA_RE.test(p)) textIds.push(id);
  }
  const contents = readBlobs(repo, textIds);
  for (const id of textIds) {
    const buf = contents.get(id);
    if (!buf || !isText(buf)) continue;
    const text = buf.toString('utf8');
    for (const m of matches(text, rules)) add(m.rule, m.match, { commit: firstCommit.get(id) || null, where: 'file content', path: blobPaths.get(id), line: lineOf(text, m.index) });
  }

  const findings = [...found.values()].sort((a, b) => (a.kind === b.kind ? (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : a.id < b.id ? -1 : 1) : a.kind === 'secret' ? -1 : 1));
  images.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.blob < b.blob ? -1 : 1));
  return { ref, head: git(repo, ['rev-parse', ref]).trim(), commits, findings, images };
}

/**
 * The findings no valid decision covers: [{finding, problem}]. Only `accepted` with a non-blank reason decides one.
 * A `fixed-by-rewrite` decision does not: the finding is in the history that was just scanned.
 */
function undecidedFindings(findings, decisions) {
  const byId = new Map((decisions || []).map((d) => [d.id, d]));
  const out = [];
  for (const finding of findings) {
    const d = byId.get(finding.id);
    if (!d) out.push({ finding, problem: 'no decision' });
    else if (d.decision === 'fixed-by-rewrite') out.push({ finding, problem: 'marked fixed-by-rewrite but it is still in the history' });
    else if (d.decision !== 'accepted') out.push({ finding, problem: `unknown decision "${d.decision}" (use "accepted" with a reason)` });
    else if (typeof d.reason !== 'string' || !d.reason.trim()) out.push({ finding, problem: 'accepted without a reason' });
  }
  return out;
}

function describe(f) {
  const o = f.occurrences[0];
  const at = o ? `${o.where}${o.path ? ' ' + o.path : ''}${o.line ? ':' + o.line : ''}${o.commit ? ' @' + o.commit.slice(0, 10) : ''}` : '';
  return `${f.id}  ${f.rule}  ${f.preview}  x${f.count}  first at ${at}`;
}

/** Writes findings.json and images.txt into `reportDir`, with each finding's decision merged in. */
function writeReport(reportDir, result, decisions) {
  fs.mkdirSync(reportDir, { recursive: true });
  const byId = new Map((decisions || []).map((d) => [d.id, d]));
  const findings = result.findings.map((f) => {
    const d = byId.get(f.id);
    return d ? { ...f, decision: d.decision, reason: d.reason } : f;
  });
  fs.writeFileSync(path.join(reportDir, 'findings.json'), JSON.stringify({ ...result, findings }, null, 2) + '\n');
  fs.writeFileSync(path.join(reportDir, 'images.txt'), result.images.map((i) => `${i.path}\t${i.blob}\t${i.commit || ''}`).join('\n') + (result.images.length ? '\n' : ''));
}

function parseArgs(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error('usage: --repo <dir> --private <file> [--ref main] [--decisions <file>] [--report <dir>]');
    opt[argv[i].slice(2)] = argv[i + 1];
  }
  if (!opt.private) throw new Error('--private <file> is required (JSON with homeUser, emails; optional machineNames)');
  return opt;
}

/** Scans, writes the report and returns {result, undecided}. Shared by this CLI and public-cut.js. */
function scanAndCheck(opt) {
  const priv = JSON.parse(fs.readFileSync(opt.private, 'utf8'));
  const decisions = opt.decisions ? JSON.parse(fs.readFileSync(opt.decisions, 'utf8')).decisions || [] : [];
  const result = scanHistory({ repo: opt.repo, priv, ref: opt.ref });
  if (opt.report) writeReport(path.resolve(opt.report), result, decisions);
  return { result, undecided: undecidedFindings(result.findings, decisions) };
}

function main(argv) {
  const { result, undecided } = scanAndCheck(parseArgs(argv));
  process.stdout.write(`scanned ${result.commits} commits at ${result.head.slice(0, 10)}: ${result.findings.length} findings, ${result.images.length} images to check by eye\n`);
  for (const u of undecided) process.stdout.write(`  ${describe(u.finding)}  [${u.problem}]\n`);
  process.exit(undecided.length ? 1 : 0);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
}

module.exports = { scanHistory, undecidedFindings, scanAndCheck, parseArgs, describe, SECRET_RULES };
