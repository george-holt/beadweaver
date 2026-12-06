'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { scanHistory, undecidedFindings } = require('./history-scan');

const emptyConfig = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hs-cfg-')), 'gitconfig');
fs.writeFileSync(emptyConfig, '');
process.env.GIT_CONFIG_GLOBAL = emptyConfig;
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'Fixture Person';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'noreply@example.invalid';

// Built from pieces so this file never holds a string a scanner would flag.
const TOKEN = 'ghp_' + 'Zq3Rt7Yw1Xk9Lm4Np8Vb2Cd6Fg0Hj5Ks1Aa9';
const HOME = 'C:\\Users\\' + 'Fixtureuser' + '\\proj';
const EMAIL = 'fixture.person' + '@example.invalid';
const PRIV = { homeUser: 'Fixtureuser', emails: [EMAIL], replacementEmail: 'noreply@example.invalid', machineNames: ['FIXTURE-PC'] };

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
function write(dir, rel, content) {
  const f = path.join(dir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}
function commit(dir, msg) {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', msg);
}
function repo(root, name) {
  const d = path.join(root, name);
  fs.mkdirSync(d);
  git(d, 'init', '-q', '-b', 'main');
  return d;
}

/** A history with a token and a home path in an early commit that a later commit deletes, an email in a message, a machine name in a file name, an image. */
function dirtyHistory(root) {
  const d = repo(root, 'dirty');
  write(d, 'src/a.ts', 'export const a = 1;\n');
  write(d, 'docs/images/shot.png', 'png-bytes');
  commit(d, 'first');
  write(d, 'config.txt', `token = ${TOKEN}\nopen ${HOME}\n`);
  commit(d, 'second');
  git(d, 'rm', '-q', 'config.txt');
  write(d, 'notes-FIXTURE-PC.md', 'nothing here\n');
  commit(d, `third, mail ${EMAIL}`);
  return d;
}

function cleanHistory(root) {
  const d = repo(root, 'clean');
  write(d, 'src/a.ts', 'export const a = 1;\n');
  commit(d, 'first');
  return d;
}

function cut(root, repoDir, decisions) {
  const privFile = path.join(root, 'private.json');
  fs.writeFileSync(privFile, JSON.stringify(PRIV));
  const args = [path.join(__dirname, 'public-cut.js'), '--repo', repoDir, '--private', privFile, '--report', path.join(root, 'report')];
  if (decisions) {
    const f = path.join(root, 'decisions.json');
    fs.writeFileSync(f, JSON.stringify(decisions));
    args.push('--decisions', f);
  }
  return spawnSync(process.execPath, args, { encoding: 'utf8' });
}

test('history scan: reports a planted token, home path, email, machine name and the images, from every commit', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hs-'));
  try {
    const d = dirtyHistory(root);
    const r = scanHistory({ repo: d, priv: PRIV });
    const byRule = (rule) => r.findings.filter((f) => f.rule === rule);
    assert.strictEqual(byRule('github-token').length, 1, 'token found although the last commit deleted it');
    assert.strictEqual(byRule('home-path').length, 1);
    assert.strictEqual(byRule('email').length, 1);
    assert.strictEqual(byRule('machine-name').length, 1);
    const tok = byRule('github-token')[0];
    assert.strictEqual(tok.occurrences[0].path, 'config.txt');
    assert.strictEqual(tok.occurrences[0].line, 1);
    assert.match(tok.occurrences[0].commit, /^[0-9a-f]{40}$/);
    assert.ok(!JSON.stringify(r).includes(TOKEN), 'a secret is never written out in full');
    assert.strictEqual(byRule('email')[0].occurrences[0].where, 'commit message');
    assert.deepStrictEqual(r.images.map((i) => i.path), ['docs/images/shot.png']);
    assert.strictEqual(r.commits, 3);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('history scan: a finding keeps its id when scanned again', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hs-'));
  try {
    const d = dirtyHistory(root);
    const ids = (r) => r.findings.map((f) => f.id).sort();
    assert.deepStrictEqual(ids(scanHistory({ repo: d, priv: PRIV })), ids(scanHistory({ repo: d, priv: PRIV })));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('public cut: refuses while any finding is undecided, and only a reasoned acceptance decides one', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hs-'));
  try {
    const d = dirtyHistory(root);
    const findings = scanHistory({ repo: d, priv: PRIV }).findings;
    assert.strictEqual(findings.length, 4);

    const none = cut(root, d);
    assert.strictEqual(none.status, 1, none.stdout + none.stderr);
    for (const f of findings) assert.ok(none.stderr.includes(f.id), `names ${f.id}`);
    assert.ok(fs.existsSync(path.join(root, 'report', 'findings.json')), 'findings file written');

    const accepted = (f) => ({ id: f.id, decision: 'accepted', reason: 'the user looked: fixture value' });
    const partial = cut(root, d, { decisions: findings.slice(1).map(accepted) });
    assert.strictEqual(partial.status, 1);
    assert.ok(partial.stderr.includes(findings[0].id));

    const noReason = cut(root, d, { decisions: findings.map((f, i) => (i === 0 ? { id: f.id, decision: 'accepted', reason: '  ' } : accepted(f))) });
    assert.strictEqual(noReason.status, 1);
    assert.match(noReason.stderr, /reason/);

    const stillThere = cut(root, d, { decisions: findings.map((f, i) => (i === 0 ? { id: f.id, decision: 'fixed-by-rewrite' } : accepted(f))) });
    assert.strictEqual(stillThere.status, 1);
    assert.match(stillThere.stderr, /still in the history/);

    const all = cut(root, d, { decisions: findings.map(accepted) });
    assert.strictEqual(all.status, 0, all.stderr);
    assert.match(all.stdout, /ready to cut/);
    const written = JSON.parse(fs.readFileSync(path.join(root, 'report', 'findings.json'), 'utf8'));
    assert.ok(written.findings.every((f) => f.decision === 'accepted' && f.reason), 'decisions recorded in the findings file');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('public cut: a history with no findings goes ahead without decisions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hs-'));
  try {
    const r = cut(root, cleanHistory(root));
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(undecidedFindings(scanHistory({ repo: path.join(root, 'clean'), priv: PRIV }).findings, []).length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
