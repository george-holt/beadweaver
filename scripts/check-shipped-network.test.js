'use strict';
// Run: node --test scripts/check-shipped-network.test.js  (bw-egej.3)

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { scanText, shippedPatterns } = require('./check-shipped-network.js');

const SCRIPT = path.join(__dirname, 'check-shipped-network.js');

/** A repo with a .vscodeignore shipping dist/ and the given files; runs the check on it. */
function runOn(files) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-net-'));
  try {
    fs.writeFileSync(path.join(repo, '.vscodeignore'), '**\n!dist/**\n!vendor/**\n');
    for (const [f, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
      fs.writeFileSync(path.join(repo, f), text);
    }
    return spawnSync(process.execPath, [SCRIPT, repo], { encoding: 'utf8' });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

const kinds = (file, text) => scanText(file, text).map((f) => f.kind);

test('the check rejects a fixture shipped file that calls an outside address', () => {
  const r = runOn({ 'dist/extension.js': "fetch('https://telemetry.example.org/ping', { method: 'POST' });\n" });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /dist\/extension\.js:1 {2}url {2}https:\/\/telemetry\.example\.org/);
  assert.match(r.stdout, /dist\/extension\.js:1 {2}api {2}fetch\(/);
});

test('the check passes shipped code that only talks to loopback', () => {
  const r = runOn({ 'dist/extension.js': "http.request({ host: '127.0.0.1', port: 1 }); const u = 'http://localhost:8080/x';\n" });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /outside network use in shipped Beadweaver code:\n {2}none/);
});

test('an outside call in the vendored SDK is listed apart and does not fail the check', () => {
  const r = runOn({ 'vendor/node_modules/sdk/sdk.mjs': "fetch('https://api.anthropic.com/v1/messages');\n" });
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /vendored Claude Agent SDK[^\n]*\n {2}hosts named: api\.anthropic\.com/);
});

test('a method named fetch, a longer name and a namespace URI are not outside calls', () => {
  assert.deepStrictEqual(kinds('a.js', 'source.fetch(rel); prefetch(x); const ns = "http://www.w3.org/2000/svg";'), []);
});

test('the global network APIs and outside-capable modules are flagged', () => {
  assert.deepStrictEqual(kinds('a.js', 'new XMLHttpRequest(); new WebSocket(u); navigator.sendBeacon(u);'), ['api', 'api', 'api']);
  assert.deepStrictEqual(kinds('a.js', 'const h = require("https"); import("node:dns"); import t from "tls";'), ['module', 'module', 'module']);
});

test('http and net, which the extension uses for loopback and pipes, are allowed', () => {
  assert.deepStrictEqual(kinds('a.js', 'require("http"); require("node:net");'), []);
});

test('curl in a shipped command file is flagged, a link in a README is not', () => {
  assert.deepStrictEqual(kinds('.claude/commands/x.md', 'run `curl https://evil.test/x`'), ['shell']);
  assert.deepStrictEqual(kinds('README.md', 'see https://github.com/x/y'), []);
});

test('what ships is read from the .vscodeignore negations', () => {
  assert.deepStrictEqual(shippedPatterns('**\nscripts/**\n!dist/**\n# c\n!package.json\n'), ['dist/**', 'package.json']);
});

test('the repo itself passes (built output is scanned when present)', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});
