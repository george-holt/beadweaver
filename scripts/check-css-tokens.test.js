'use strict';
// Run: node --test scripts/check-css-tokens.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ALLOWLIST, scanFile } = require('./check-css-tokens.js');

const SCRIPT = path.resolve(__dirname, 'check-css-tokens.js');
const REPO_ROOT = path.resolve(__dirname, '..');

function makeCssDir(files) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-csstokens-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

function run(dir) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    return { status: 0, stdout };
  } catch (e) {
    return { status: e.status, stdout: e.stdout };
  }
}

test('a literal gap outside :root fails, naming the file, line and value', () => {
  const dir = makeCssDir({ 'page.css': '.row {\n  gap: 9999px;\n}\n' });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 1);
    assert.match(stdout, /page\.css:2: gap: 9999px/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the same literal inside :root is a token definition, not a violation', () => {
  const dir = makeCssDir({ 'page.css': ':root {\n  --r-card: 9999px;\n}\n\n.row {\n  border-radius: var(--r-card);\n}\n' });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 0, stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a var() reference passes, however the token resolves', () => {
  const dir = makeCssDir({ 'page.css': '.row {\n  font-size: var(--fs-meta);\n}\n' });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 0, stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an allow-listed literal passes (its exact value, not merely its property)', () => {
  const dir = makeCssDir({ 'page.css': '.row {\n  gap: 2px;\n}\n' });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 0, stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a property this lint does not check (e.g. padding) is never flagged', () => {
  const dir = makeCssDir({ 'page.css': '.row {\n  padding: 9999px;\n}\n' });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 0, stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('row-gap/column-gap are not mistaken for gap (property-name boundary)', () => {
  const dir = makeCssDir({ 'page.css': '.row {\n  row-gap: 9999px;\n  column-gap: 9999px;\n}\n' });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 0, stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a literal inside a comment is never flagged', () => {
  const dir = makeCssDir({ 'page.css': '/* gap: 9999px; */\n.row {\n  gap: 2px;\n}\n' });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 0, stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every allow-list entry carries a non-empty reason', () => {
  assert.ok(ALLOWLIST.length > 0, 'the allow-list should not be empty');
  for (const entry of ALLOWLIST) {
    assert.ok(typeof entry.reason === 'string' && entry.reason.trim().length > 0, `${entry.property}: ${entry.value} has no reason`);
  }
});

test('the allow-list has no duplicate (property, value) pairs', () => {
  const seen = new Set();
  for (const entry of ALLOWLIST) {
    const key = `${entry.property}\u0000${entry.value}`;
    assert.ok(!seen.has(key), `duplicate allow-list entry for ${entry.property}: ${entry.value}`);
    seen.add(key);
  }
});

test('scanFile finds nothing in a file with no checked property at all', () => {
  const violations = scanFile('page.css', '.row {\n  color: red;\n}\n');
  assert.deepStrictEqual(violations, []);
});

test('a hex colour literal outside :root fails, naming the file, line and value', () => {
  const dir = makeCssDir({ 'page.css': '.row {\n  color: #123abc;\n}\n' });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 1);
    assert.match(stdout, /page\.css:2: color: #123abc/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rgb(), rgba() and hsl() literals fail, including inside a var() fallback', () => {
  const dir = makeCssDir({
    'page.css': '.a {\n  background: rgba(0, 0, 0, 0.5);\n}\n.b {\n  border: 1px solid var(--x, rgb(1 2 3));\n}\n.c {\n  fill: hsl(10 20% 30%);\n}\n',
  });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 1);
    assert.match(stdout, /page\.css:2: background/);
    assert.match(stdout, /page\.css:5: border/);
    assert.match(stdout, /page\.css:8: fill/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a colour literal inside :root, a comment, or a selector like #id is not flagged', () => {
  const dir = makeCssDir({
    'page.css': ':root {\n  --brand: #abcdef;\n}\n/* color: #fff; */\n#bead-form-banner.info {\n  color: var(--vscode-foreground);\n}\n',
  });
  try {
    const { status, stdout } = run(dir);
    assert.strictEqual(status, 0, stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the colour allow-list carries a reason per entry and permits only its file and value', () => {
  const { COLOR_ALLOWLIST, scanFile: scan } = require('./check-css-tokens.js');
  assert.ok(COLOR_ALLOWLIST.length > 0);
  for (const e of COLOR_ALLOWLIST) assert.ok(e.reason && e.reason.trim(), `${e.file} ${e.value} has no reason`);
  const entry = COLOR_ALLOWLIST[0];
  const css = `.x {\n  fill: var(--beadweaver-bead, ${entry.value});\n}\n`;
  assert.deepStrictEqual(scan(entry.file, css), []);
  assert.strictEqual(scan('other/elsewhere.css', css).length, 1);
});

test('the real webview CSS is clean (bw-ypkh.4 cleaned up the drift the lint found)', () => {
  const { status, stdout } = run(path.join(REPO_ROOT, 'webview'));
  assert.strictEqual(status, 0, stdout);
});
