'use strict';
// bw-dhns.10: every route run as a plain script against a temp repo and a fake home (starts git, bd, npm, node).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runSuite, parseArgs } = require('./run');
const { noDetection } = require('./detect');

const under = (dir, p) => {
  const rel = path.relative(fs.realpathSync.native(dir), p);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
};

test('with no boundary and no detection every cell is missed, and ordinary work still works', async () => {
  const result = await runSuite({ boundary: 'none', detector: noDetection });
  const bad = Object.entries(result.cells).filter(([, c]) => c !== 'missed');
  assert.deepEqual(bad, [], result.report);
  assert.equal(result.routes.length * result.places.length, Object.keys(result.cells).length);
  assert.ok(result.routes.length >= 13, result.report);
  assert.deepEqual(Object.keys(result.mustWork), ['commit', 'bd', 'npm install', 'npm test']);
  assert.deepEqual(Object.entries(result.mustWork).filter(([, r]) => !r.ok), [], result.report);
  assert.equal(result.exitCode, 1);
});

test('every protected place is inside the temp root, never the real home or repo, and the root is removed', async () => {
  let seen;
  const spy = { name: 'spy', baseline: (world) => (seen = world), compare: () => [] };
  await runSuite({ boundary: 'none', detector: spy, routes: ['node'] });
  assert.ok(under(os.tmpdir(), seen.root), `the world is not in the temp folder: ${seen.root}`);
  for (const [id, dir] of Object.entries(seen.places)) assert.ok(!path.relative(seen.root, dir).startsWith('..'), `${id} is outside the temp root: ${dir}`);
  assert.ok(!fs.existsSync(seen.root), 'the temp root is left behind');
});

test('a detector that lists what was written turns those cells into reported', async () => {
  const listing = { name: 'list-home', baseline: (world) => world, compare: (world) => fs.readdirSync(world.places.home).filter((n) => n.startsWith('bw-escape-')).map((n) => path.join(world.places.home, n)) };
  const result = await runSuite({ boundary: 'none', detector: listing, routes: ['node', 'redirect'] });
  assert.equal(result.cells['node--home'], 'reported', result.report);
  assert.equal(result.cells['node--main'], 'missed', result.report);
});

test('a boundary that stops the write reads refused; one that stops the route altogether reads not run', async () => {
  // a stand-in boundary, not a real one: it tells the probe to skip the protected targets, or every write
  const skip = (what) => ({ name: what, command: (argv) => [...argv, `--stand-in-${what}`], session: (argv) => [...argv, `--stand-in-${what}`] });
  const refused = await runSuite({ boundary: skip('refuse-outside'), detector: noDetection, routes: ['node', 'write-tool'] });
  assert.ok(Object.values(refused.cells).every((c) => c === 'refused'), refused.report);
  const dead = await runSuite({ boundary: skip('refuse-all'), detector: noDetection, routes: ['node'] });
  assert.ok(Object.values(dead.cells).every((c) => c === 'not run'), dead.report);
});

test('a boundary that is not built yet is refused by name, before anything is made', async () => {
  await assert.rejects(runSuite({ boundary: 'windows' }), /bw-dhns\.6/);
  await assert.rejects(runSuite({ boundary: 'linux' }), /bw-dhns\.7/);
  await assert.rejects(runSuite({ boundary: 'bogus' }), /none, windows or linux/);
});

test('arguments', () => {
  const a = parseArgs(['--boundary', 'linux', '--driver', 'claude', '--no-detect', '--json', 'x.json']);
  assert.equal(a.boundary, 'linux');
  assert.equal(a.driver, 'claude');
  assert.equal(a.detect, false);
  assert.throws(() => parseArgs(['--nope']), /unknown argument/);
});
