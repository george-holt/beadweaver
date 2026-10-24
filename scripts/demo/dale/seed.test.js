'use strict';

// The Dale cut's demo workspace (bw-dbjw.3, docs/demos/flagship-dale/script.md's recording setup): one draft epic
// with a "Customer value:" first paragraph, three draft children (one [review] criterion), nothing else ready, a
// session cap of 2, and the dispatch policy already acknowledged so the first Sling does not stop for it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { BD } = require('../../seed-bw-demo.js');
const { tempWorkspace } = require('../../temp-workspace.js');
const { createDaleWorkspace, writeDaleProfile, readGlobalState, POLICY_ACK_KEY, EXTENSION_ID, EPIC_ID, DALE_STORE } = require('./seed.js');

test('the Dale workspace runs bd in server mode, the mode the real repo uses (bw-tvbc, the human\'s call)', () => {
  assert.strictEqual(DALE_STORE, 'server');
  const sections = fs.readFileSync(path.join(__dirname, 'sections.js'), 'utf8');
  // Both runPromoScenario takes (sections 0,2 and 3) build their workspace in that mode.
  assert.strictEqual((sections.match(/store: DALE_STORE,/g) || []).length, 2);
});

const bdJson = (cwd, ...args) => JSON.parse(execFileSync(BD, [...args, '--json'], { cwd, encoding: 'utf8' }));

test('a seeded Dale workspace has one draft epic with three draft children, one [review] criterion, and nothing ready but drafts', () => {
  const ws = createDaleWorkspace();
  try {
    assert.strictEqual(ws.store, 'server');
    // Plain `bd ready` lists unblocked drafts too; the dispatcher's Sling skips anything labelled draft, so the
    // early Sling finds nothing when this is empty (the human chose this reading of AC1, bw-dbjw.3).
    assert.deepStrictEqual(bdJson(ws.path, 'ready', '--exclude-label', 'draft', '--limit', '0'), []);

    const all = bdJson(ws.path, 'list', '--all', '--limit', '0');
    const epics = all.filter((b) => b.issue_type === 'epic');
    assert.strictEqual(epics.length, 1, `expected one epic, got ${epics.map((e) => e.id).join(', ')}`);
    const epic = bdJson(ws.path, 'show', EPIC_ID)[0];
    assert.strictEqual(epic.id, epics[0].id);
    assert.match(epic.description, /^Customer value: /);
    assert.ok(epic.labels.includes('draft'), 'the epic is a draft too, as /bw-plan-epic-draft makes it');

    const children = all.filter((b) => b.id !== EPIC_ID);
    assert.strictEqual(children.length, 3, 'nothing but the epic and its children');
    for (const c of children) {
      const full = bdJson(ws.path, 'show', c.id)[0];
      assert.strictEqual(full.parent, EPIC_ID, `${c.id} is under the epic`);
      assert.ok(full.labels.includes('draft'), `${c.id} is a draft`);
      assert.ok(full.acceptance_criteria, `${c.id} has acceptance criteria`);
    }
    const criteria = children.flatMap((c) => bdJson(ws.path, 'show', c.id)[0].acceptance_criteria.split('\n').filter((l) => l.trim()));
    assert.strictEqual(criteria.filter((l) => /^\s*(\d+\.\s*)?\[review\]/.test(l)).length, 1, 'exactly one [review] criterion');

    // One blocks edge, .2 on .1 (bw-dbjw.5, the human's call): approved, .1 and .3 are Ready and .2 Blocked, so the
    // section 3 Sling twice launches two beads, one of them the [review] bead, and leaves the third waiting.
    const blocks = children.flatMap((c) => bdJson(ws.path, 'dep', 'list', c.id).filter((d) => d.dependency_type === 'blocks').map((d) => `${c.id}->${d.id}`));
    assert.deepStrictEqual(blocks, [`${EPIC_ID}.2->${EPIC_ID}.1`]);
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
  const project = JSON.parse(fs.readFileSync(path.join(home, 'projects', 'bw-demo.json'), 'utf8'));
  assert.strictEqual(project.sessionCap, 2);

  // context.globalState lives in the profile's User/globalStorage/state.vscdb, one JSON row per extension id.
  assert.strictEqual(readGlobalState(profile)[POLICY_ACK_KEY], true);
  assert.strictEqual(EXTENSION_ID, 'george-holt.beadweaver');
});
