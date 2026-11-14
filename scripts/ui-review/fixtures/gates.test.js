'use strict';
// bw-gvea: every Gates fixture, applied to a scratch workspace and home, reads back through the built bw as the policy it
// promises (`expect`); applyFixture refuses anything outside the temp root.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');
const { showGate, GATES } = require('../../gates/show.js');
const { FIXTURES, applyFixture } = require('./gates.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const BW = path.join(ROOT, 'dist', 'bw.js');

test.before(() => {
  if (!fs.existsSync(BW)) { execFileSync(process.execPath, [path.join(ROOT, 'esbuild.js')], { cwd: ROOT, stdio: 'inherit' }); }
});

function scratch() {
  const workspace = tempWorkspace('bw-gates-fx-ws-');
  const home = tempWorkspace('bw-gates-fx-home-');
  execFileSync('git', ['init', '-q'], { cwd: workspace });
  return { workspace, home, done: () => { removeTempWorkspace(workspace); removeTempWorkspace(home); } };
}

/** The effective policy as the product reads it: show.js's reader per gate, and `bw settings show` for the entries and areas. */
function readBack(workspace, home) {
  const env = { ...process.env, BEADWEAVER_HOME: home };
  const saved = process.env.BEADWEAVER_HOME;
  process.env.BEADWEAVER_HOME = home;
  try {
    const modes = {};
    for (const gate of GATES) { modes[gate] = showGate(gate, { bin: BW, cwd: workspace }).mode; }
    const r = spawnSync(process.execPath, [BW, 'settings', 'show'], { cwd: workspace, env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return { modes, text: r.stdout };
  } finally {
    if (saved === undefined) { delete process.env.BEADWEAVER_HOME; } else { process.env.BEADWEAVER_HOME = saved; }
  }
}

test('there is a fixture for each state the bead names, each with a story', () => {
  for (const name of ['defaults', 'three-layers', 'merge-locked', 'area-rule', 'invalid-settings', 'long-names']) {
    assert.ok(FIXTURES[name], `fixture ${name}`);
    assert.ok(FIXTURES[name].story.length > 40, `${name} has a story`);
    assert.ok(FIXTURES[name].expect.modes, `${name} has expected modes`);
  }
});

for (const [name, fixture] of Object.entries(FIXTURES)) {
  test(`fixture ${name}: the effective policy read back equals expect`, (t) => {
    const s = scratch();
    t.after(s.done);
    applyFixture(s.workspace, s.home, name);
    const got = readBack(s.workspace, s.home);
    assert.deepStrictEqual(got.modes, fixture.expect.modes);
    for (const line of fixture.expect.lines || []) { assert.ok(got.text.includes(line), `settings show has "${line}":\n${got.text}`); }
  });
}

test('the team layer is landed on refs/beadweaver/main and leaves the working tree clean', (t) => {
  const s = scratch();
  t.after(s.done);
  applyFixture(s.workspace, s.home, 'merge-locked');
  assert.match(execFileSync('git', ['show', 'refs/beadweaver/main:.beadweaver/settings.json'], { cwd: s.workspace, encoding: 'utf8' }), /"minimum"/);
  assert.strictEqual(execFileSync('git', ['status', '--porcelain'], { cwd: s.workspace, encoding: 'utf8' }), '');
});

test('applyFixture refuses a workspace or home outside the temp root, and writes nothing', (t) => {
  const s = scratch();
  t.after(s.done);
  const outside = path.join(ROOT, 'bw-gvea-should-not-exist');
  assert.throws(() => applyFixture(outside, s.home, 'defaults'), /outside the temp root/);
  assert.throws(() => applyFixture(s.workspace, outside, 'three-layers'), /outside the temp root/);
  assert.throws(() => applyFixture(s.workspace, path.join(ROOT, 'x', '..', 'y'), 'defaults'), /outside the temp root/);
  assert.strictEqual(fs.existsSync(outside), false);
  assert.deepStrictEqual(fs.readdirSync(s.home), []);
});

test('applyFixture rejects an unknown fixture name', (t) => {
  const s = scratch();
  t.after(s.done);
  assert.throws(() => applyFixture(s.workspace, s.home, 'nope'), /unknown fixture "nope"/);
});
