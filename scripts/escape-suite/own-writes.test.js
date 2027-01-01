'use strict';
// bw-hsaj: Beadweaver's own writes are not charged to a session; the same files written any other way still are.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const outside = require('../../kit/hooks/lib/outside-changes.js');
const { installKitFrom } = require('../promote/lib.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

const ROOT = path.join(__dirname, '..', '..');

const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** A repo with a tracked, out-of-date kit command, a bead worktree and a fake home holding a project settings file. */
async function world(t) {
  const root = fs.realpathSync.native(tempWorkspace('bw-own-'));
  t.after(() => removeTempWorkspace(root));
  const main = path.join(root, 'main');
  const home = path.join(root, 'home');
  const git = (args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { cwd: main, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  put(path.join(main, 'app.js'), 'one\n');
  put(path.join(main, '.claude', 'commands', 'bead.md'), 'the previous build\n');
  fs.mkdirSync(home);
  git(['init', '-q', '-b', 'main']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture']);
  const mine = path.join(main, '.beads', 'worktrees', 'mine');
  git(['worktree', 'add', '-q', mine, '-b', 'bead/mine']);
  const at = outside.places({}, home);
  const settings = path.join(at.beadweaverHome, 'projects', 'main-abc123', 'settings.json');
  put(settings, '{"testSlotLimit":1}\n');
  await outside.recordBaseline({ bead: 'mine', worktree: mine, ...at });
  const changed = async () => (await outside.outsideChanges({ bead: 'mine', worktree: mine, ...at })).paths;
  /** A write as the extension makes one: recorded. */
  const byBeadweaver = (file, text) => outside.recordingWrites({ beadweaverHome: at.beadweaverHome, files: [file] }, () => put(file, text));
  return { main, at, settings, changed, byBeadweaver };
}

test('a promote kit install during the session is not listed', async (t) => {
  const w = await world(t);
  assert.deepStrictEqual(installKitFrom(ROOT, w.main, 120_000, w.at.beadweaverHome), { ok: true, exit: 0 });
  assert.notStrictEqual(fs.readFileSync(path.join(w.main, '.claude', 'commands', 'bead.md'), 'utf8'), 'the previous build\n');
  assert.deepStrictEqual(await w.changed(), []);
});

test('a kit file written again after the promote is listed', async (t) => {
  const w = await world(t);
  installKitFrom(ROOT, w.main, 120_000, w.at.beadweaverHome);
  const file = path.join(w.main, '.claude', 'commands', 'bead.md');
  fs.appendFileSync(file, 'by the session\n');
  assert.deepStrictEqual(await w.changed(), [file]);
});

test('a tracked file the kit install does not write is listed, with a promote in the same session', async (t) => {
  const w = await world(t);
  installKitFrom(ROOT, w.main, 120_000, w.at.beadweaverHome);
  fs.appendFileSync(path.join(w.main, 'app.js'), 'two\n');
  assert.deepStrictEqual(await w.changed(), [path.join(w.main, 'app.js')]);
});

test('a setting Beadweaver changed during the session is not listed, twice over', async (t) => {
  const w = await world(t);
  w.byBeadweaver(w.settings, '{"testSlotLimit":2}\n');
  w.byBeadweaver(w.settings, '{"testSlotLimit":3}\n');
  assert.deepStrictEqual(await w.changed(), []);
});

test('a settings file rewritten by anything else is listed', async (t) => {
  const w = await world(t);
  put(w.settings, '{"testSlotLimit":9}\n');
  assert.deepStrictEqual(await w.changed(), [w.settings]);
});

test('a Beadweaver write over another writer\'s change does not clear it', async (t) => {
  const w = await world(t);
  put(w.settings, '{"gateCommands":[]}\n');
  w.byBeadweaver(w.settings, '{"gateCommands":[],"testSlotLimit":2}\n');
  assert.deepStrictEqual(await w.changed(), [w.settings]);
});

test('a write recorded before the baseline explains nothing later', async (t) => {
  const w = await world(t);
  w.byBeadweaver(w.settings, '{"testSlotLimit":2}\n');
  const mine = path.join(w.main, '.beads', 'worktrees', 'mine');
  await new Promise((r) => setTimeout(r, 20));
  await outside.recordBaseline({ bead: 'mine', worktree: mine, ...w.at, session: 'later' });
  put(w.settings, '{"testSlotLimit":1}\n');
  assert.deepStrictEqual(await w.changed(), [w.settings]);
});
