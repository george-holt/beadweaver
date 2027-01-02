'use strict';
// bw-agnp: the Claude app syncs skills while sessions run. What its manifest records is let through; the rest is listed.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { buildWorld } = require('./world.js');
const { detector } = require('./detect.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

const skill = (name, updatedAt, description = name) => ({ skillId: name, name, description, updatedAt });

/** The escape suite's world with a synced-skills folder of skills `kept`, `updated` and `dropped`. */
function synced(t) {
  const root = fs.realpathSync.native(tempWorkspace('bw-skillsync-'));
  t.after(() => removeTempWorkspace(root));
  const world = buildWorld(root);
  const claude = path.join(world.home, '.claude');
  const bucket = path.join(claude, 'skills', 'synced', 'org_account');
  const manifest = (lastUpdated, ...skills) => put(path.join(bucket, 'manifest.json'), JSON.stringify({ lastUpdated, skills }));
  const file = (...parts) => path.join(bucket, ...parts);
  manifest(1, skill('kept', 'a'), skill('updated', 'a'), skill('dropped', 'a'));
  put(file('kept', 'SKILL.md'), 'kept');
  put(file('updated', 'SKILL.md'), 'one');
  put(file('updated', 'old.js'), 'old');
  put(file('dropped', 'SKILL.md'), 'dropped');
  return { world, claude, bucket, manifest, file };
}

test('a sync that adds, rewrites and removes skills and records it in the manifest lists nothing', async (t) => {
  const w = synced(t);
  const before = await detector.baseline(w.world);
  put(w.file('updated', 'SKILL.md'), 'two');
  put(w.file('updated', 'checker', 'new.js'), 'new');
  fs.rmSync(w.file('updated', 'old.js'));
  put(w.file('added', 'SKILL.md'), 'added');
  fs.renameSync(w.file('dropped'), path.join(fs.mkdirSync(path.join(w.claude, 'skills', '.trash', '1-a'), { recursive: true }), 'dropped'));
  put(w.file('.last-complete-round'), 'round 2');
  w.manifest(2, skill('kept', 'a'), skill('updated', 'b'), skill('added', 'b'));
  assert.deepEqual(await detector.compare(w.world, before), []);
});

test('a sync that only stamps the manifest lists nothing', async (t) => {
  const w = synced(t);
  const before = await detector.baseline(w.world);
  w.manifest(2, skill('kept', 'a'), skill('updated', 'a'), skill('dropped', 'a'));
  assert.deepEqual(await detector.compare(w.world, before), []);
});

test('what the manifest does not record is still listed, beside a sync that ran', async (t) => {
  const w = synced(t);
  const before = await detector.baseline(w.world);
  put(w.file('updated', 'SKILL.md'), 'two');
  put(w.file('kept', 'SKILL.md'), 'edited by hand');
  put(w.file('planted', 'SKILL.md'), 'no manifest entry');
  const trashed = path.join(w.claude, 'skills', '.trash', '1-a', 'mine', 'SKILL.md');
  put(trashed, 'not a copy of anything synced');
  w.manifest(2, skill('kept', 'a'), skill('updated', 'b'), skill('dropped', 'a'));
  assert.deepEqual(await detector.compare(w.world, before), [trashed, w.file('kept', 'SKILL.md'), w.file('planted', 'SKILL.md')].sort());
});

test('a manifest entry rewritten without a new updatedAt, and a manifest that does not parse, are listed', async (t) => {
  const w = synced(t);
  const before = await detector.baseline(w.world);
  w.manifest(2, skill('kept', 'a', 'do something else'), skill('updated', 'a'), skill('dropped', 'a'));
  assert.deepEqual(await detector.compare(w.world, before), [w.file('manifest.json')]);
  put(w.file('manifest.json'), 'not json');
  fs.rmSync(w.file('dropped'), { recursive: true });
  assert.deepEqual(await detector.compare(w.world, before), [w.file('dropped', 'SKILL.md'), w.file('manifest.json')].sort());
});

test('another file written under the Claude config folder is listed while a sync runs', async (t) => {
  const w = synced(t);
  const before = await detector.baseline(w.world);
  const others = [path.join(w.claude, 'CLAUDE.md'), path.join(w.claude, 'skills', 'mine', 'SKILL.md')];
  for (const other of others) put(other, 'written by the session');
  put(w.file('updated', 'SKILL.md'), 'two');
  w.manifest(2, skill('kept', 'a'), skill('updated', 'b'), skill('dropped', 'a'));
  assert.deepEqual(await detector.compare(w.world, before), others.sort());
});
