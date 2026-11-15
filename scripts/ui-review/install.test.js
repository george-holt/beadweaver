'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, configPath, KEY } = require('./install.js');

const SERVER = path.resolve(__dirname, 'mcp-server.js');
const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-install-test-'));
const cfg = (appdata) => configPath({ appdata, platform: 'win32' });
const opts = (appdata, more = {}) => ({ appdata, platform: 'win32', server: SERVER, ...more });
const read = (appdata) => JSON.parse(fs.readFileSync(cfg(appdata), 'utf8'));
const seed = (appdata, v) => {
  fs.mkdirSync(path.dirname(cfg(appdata)), { recursive: true });
  fs.writeFileSync(cfg(appdata), typeof v === 'string' ? v : JSON.stringify(v));
};
const backups = (appdata) => fs.readdirSync(path.dirname(cfg(appdata))).filter((n) => n.includes('.bak-'));

test('the config lives under APPDATA\\Claude, and never the real one in a test', () => {
  const a = fresh();
  assert.strictEqual(cfg(a), path.join(a, 'Claude', 'claude_desktop_config.json'));
});

test('install preserves existing servers and other keys, writes a backup, adds node + the absolute server path', () => {
  const a = fresh();
  seed(a, { theme: 'x', mcpServers: { other: { command: 'npx', args: ['y'] } } });
  const r = run(opts(a));
  assert.ok(r.changed);
  const c = read(a);
  assert.deepStrictEqual(c.mcpServers.other, { command: 'npx', args: ['y'] });
  assert.strictEqual(c.theme, 'x');
  assert.deepStrictEqual(c.mcpServers[KEY], { command: 'node', args: [SERVER] });
  assert.ok(path.isAbsolute(c.mcpServers[KEY].args[0]));
  const b = backups(a);
  assert.strictEqual(b.length, 1);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(path.dirname(cfg(a)), b[0]), 'utf8')), { theme: 'x', mcpServers: { other: { command: 'npx', args: ['y'] } } });
  assert.match(r.message, /Restart Claude Desktop/);
});

test('a second install is idempotent: no change, no new backup', () => {
  const a = fresh();
  seed(a, { mcpServers: { other: { command: 'npx' } } });
  run(opts(a));
  const before = fs.readFileSync(cfg(a), 'utf8');
  const r = run(opts(a, { now: new Date(Date.now() + 5000) }));
  assert.strictEqual(r.changed, false);
  assert.strictEqual(fs.readFileSync(cfg(a), 'utf8'), before);
  assert.strictEqual(backups(a).length, 1);
});

test('install creates the file when there is none (no backup to take)', () => {
  const a = fresh();
  const r = run(opts(a));
  assert.ok(r.changed);
  assert.strictEqual(r.backup, undefined);
  assert.deepStrictEqual(Object.keys(read(a).mcpServers), [KEY]);
});

test('install moves a stale entry for this server to the current path', () => {
  const a = fresh();
  seed(a, { mcpServers: { [KEY]: { command: 'node', args: ['C:\\old\\mcp-server.js'] } } });
  assert.ok(run(opts(a)).changed);
  assert.deepStrictEqual(read(a).mcpServers[KEY].args, [SERVER]);
});

test('uninstall removes only this entry', () => {
  const a = fresh();
  seed(a, { mcpServers: { other: { command: 'npx' }, [KEY]: { command: 'node', args: [SERVER] } }, keep: 1 });
  const r = run(opts(a, { uninstall: true }));
  assert.ok(r.changed);
  const c = read(a);
  assert.deepStrictEqual(c, { mcpServers: { other: { command: 'npx' } }, keep: 1 });
  assert.strictEqual(backups(a).length, 1);
});

test('uninstall when absent changes nothing', () => {
  const a = fresh();
  seed(a, { mcpServers: { other: { command: 'npx' } } });
  const before = fs.readFileSync(cfg(a), 'utf8');
  assert.strictEqual(run(opts(a, { uninstall: true })).changed, false);
  assert.strictEqual(fs.readFileSync(cfg(a), 'utf8'), before);
  assert.strictEqual(backups(a).length, 0);
});

test('a config that is not JSON is refused and left alone', () => {
  const a = fresh();
  seed(a, '{ "mcpServers": ');
  assert.throws(() => run(opts(a)), /not valid JSON/);
  assert.strictEqual(fs.readFileSync(cfg(a), 'utf8'), '{ "mcpServers": ');
  assert.strictEqual(backups(a).length, 0);
});
