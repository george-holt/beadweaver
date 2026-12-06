'use strict';

// The Dale cut's demo workspace (bw-dbjw.3, docs/demos/flagship-dale/script.md's recording setup): one epic with a
// "Customer value:" first paragraph and three children (one [review] criterion), as /plan-epic leaves them after the
// human's yes -- open, no draft label (bw-vjtr; bw-pyyk removed the draft-planning command) -- nothing else in the
// store, a session cap of 2, and the dispatch policy already acknowledged so the first Sling does not stop for it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { BD } = require('../../seed-bw-demo.js');
const { tempWorkspace } = require('../../temp-workspace.js');
const { createDaleWorkspace, clearBeads, writeDaleProfile, readGlobalState, POLICY_ACK_KEY, EXTENSION_ID, EPIC_ID, DALE_STORE } = require('./seed.js');

test('the Dale workspace runs bd in server mode, the mode the real repo uses (bw-tvbc, the human\'s call)', () => {
  assert.strictEqual(DALE_STORE, 'server');
  const sections = fs.readFileSync(path.join(__dirname, 'sections.js'), 'utf8');
  // Both runPromoScenario takes (sections 0,2 and 3) build their workspace in that mode.
  assert.strictEqual((sections.match(/store: DALE_STORE,/g) || []).length, 2);
});

const bdJson = (cwd, ...args) => JSON.parse(execFileSync(BD, [...args, '--json'], { cwd, encoding: 'utf8' }));

test('a seeded Dale workspace has one epic with three open children, one [review] criterion, and nothing else', () => {
  const ws = createDaleWorkspace();
  try {
    assert.strictEqual(ws.store, 'server');
    // Only the epic's two unblocked children are ready: section 3's Sling twice launches exactly those.
    assert.deepStrictEqual(bdJson(ws.path, 'ready', '--limit', '0').map((b) => b.id).filter((id) => id !== EPIC_ID).sort(), [`${EPIC_ID}.1`, `${EPIC_ID}.3`]);

    const all = bdJson(ws.path, 'list', '--all', '--limit', '0');
    const epics = all.filter((b) => b.issue_type === 'epic');
    assert.strictEqual(epics.length, 1, `expected one epic, got ${epics.map((e) => e.id).join(', ')}`);
    const epic = bdJson(ws.path, 'show', EPIC_ID)[0];
    assert.strictEqual(epic.id, epics[0].id);
    assert.match(epic.description, /^Customer value: /);
    assert.ok(!(epic.labels ?? []).includes('draft'), 'no draft label: /plan-epic creates open beads once the human says yes');

    const children = all.filter((b) => b.id !== EPIC_ID);
    assert.strictEqual(children.length, 3, 'nothing but the epic and its children');
    for (const c of children) {
      const full = bdJson(ws.path, 'show', c.id)[0];
      assert.strictEqual(full.parent, EPIC_ID, `${c.id} is under the epic`);
      assert.ok(!(full.labels ?? []).includes('draft'), `${c.id} is not a draft`);
      assert.ok(full.acceptance_criteria, `${c.id} has acceptance criteria`);
    }
    const criteria = children.flatMap((c) => bdJson(ws.path, 'show', c.id)[0].acceptance_criteria.split('\n').filter((l) => l.trim()));
    assert.strictEqual(criteria.filter((l) => /^\s*(\d+\.\s*)?\[review\]/.test(l)).length, 1, 'exactly one [review] criterion');

    // One blocks edge, .2 on .1 (bw-dbjw.5, the human's call): approved, .1 and .3 are Ready and .2 Blocked, so the
    // section 3 Sling twice launches two beads, one of them the [review] bead, and leaves the third waiting.
    const blocks = children.flatMap((c) => bdJson(ws.path, 'dep', 'list', c.id).filter((d) => d.dependency_type === 'blocks').map((d) => `${c.id}->${d.id}`));
    assert.deepStrictEqual(blocks, [`${EPIC_ID}.2->${EPIC_ID}.1`]);

    // Section 2's take starts from an empty store: the beads are created on camera by the planning chat's yes.
    clearBeads(ws.path);
    assert.deepStrictEqual(bdJson(ws.path, 'list', '--all', '--limit', '0'), []);
  } finally {
    try {
      ws.cleanup();
    } catch (e) {
      // A just-exited bd/dolt child can still hold the directory on Windows (EBUSY); a leaked temp dir is not a
      // failure of the seed, as in createDemoRun's cleanup. scripts/sweep-temp.js removes what this leaves.
      console.error(`could not remove ${ws.root}: ${e.message}`);
    }
  }
});

test('the Dale profile caps sessions at 2 and records the dispatch policy as acknowledged', () => {
  const scratch = tempWorkspace('bw-dale-profile-');
  const profile = path.join(scratch, 'profile');
  const home = path.join(scratch, 'home');
  writeDaleProfile(profile, { home, workspace: path.join(scratch, 'bw-demo') });

  const settings = JSON.parse(fs.readFileSync(path.join(profile, 'User', 'settings.json'), 'utf8'));
  assert.strictEqual(settings['beadweaver.lite.maxSessions'], 2);
  // The cap the extension actually enforces is the per-project file under BEADWEAVER_HOME (src/settings/projectSettings.ts).
  const project = JSON.parse(fs.readFileSync(require('../../../kit/hooks/lib/project-key.js').projectSettingsFile(home, require('../../../kit/hooks/lib/project-key.js').projectKey(path.join(scratch, 'bw-demo'))), 'utf8'));
  assert.strictEqual(project.sessionCap, 2);

  // context.globalState lives in the profile's User/globalStorage/state.vscdb, one JSON row per extension id.
  assert.strictEqual(readGlobalState(profile)[POLICY_ACK_KEY], true);
  assert.strictEqual(EXTENSION_ID, 'george-holt.beadweaver');
});
