'use strict';

// The explainer film's demo workspace (bw-zdzd.2): Dale's (scripts/demo/dale/seed.js) -- one epic with a
// "Customer value:" first paragraph, three open children as /plan-epic creates them on the human's yes (bw-vjtr), one
// [review] criterion, nothing else, a session cap of 2 and the dispatch policy acknowledged -- plus seeded cost data on
// the bead the film merges, so its decision screen's Bill shows tokens and dollars (scripted demo sessions record
// none: docs/demos/flagship-dale/script.md).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');

const { BD } = require('../../seed-bw-demo.js');
const { tempWorkspace } = require('../../temp-workspace.js');
const { createExplainerWorkspace, writeExplainerProfile, readGlobalState, POLICY_ACK_KEY, EPIC_ID, MERGE_BEAD, ASK_BEAD, README_BEAD, LANDED_BEAD, SEEDED_USAGE, BILLING_MODE } = require('./seed.js');
const { KEPT_RATE } = require('./sections457.js');

const bdJson = (cwd, ...args) => JSON.parse(execFileSync(BD, [...args, '--json'], { cwd, encoding: 'utf8' }));

/** src/views/decisionHtml.ts, bundled in memory by esbuild (no out/ build needed): the decision screen's own code. */
function loadDecisionHtml() {
  const root = path.join(__dirname, '..', '..', '..');
  const { outputFiles } = require('esbuild').buildSync({
    entryPoints: [path.join(root, 'src', 'views', 'decisionHtml.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['vscode'],
    write: false,
  });
  const m = new Module(path.join(root, 'decisionHtml.bundle.js'));
  m.paths = Module._nodeModulePaths(root);
  m._compile(outputFiles[0].text, m.id);
  return m.exports;
}

let ws;
test.before(() => {
  ws = createExplainerWorkspace();
});
test.after(() => {
  try {
    ws?.cleanup();
  } catch (e) {
    // A just-exited bd/dolt child can still hold the directory on Windows (EBUSY), as in Dale's seed test;
    // scripts/sweep-temp.js removes what this leaves.
    console.error(`could not remove ${ws.root}: ${e.message}`);
  }
});

test('the explainer workspace has the spec-driven epic (bw-yhez, bw-kcmp): a Customer-value epic, eight open children, one [review] criterion, only .1, .2 and .3 ready, .4 to .8 blocked', () => {
  // Sling epic starts exactly the epic's three unblocked children (the roots); the other five wait (spec.js).
  assert.deepStrictEqual(bdJson(ws.path, 'ready', '--limit', '0').map((b) => b.id).filter((id) => id !== EPIC_ID).sort(), [`${EPIC_ID}.1`, `${EPIC_ID}.2`, `${EPIC_ID}.3`]); // the epic's three roots and nothing else: no bead outside the epic is open (bw-rzbq)
  assert.deepStrictEqual(bdJson(ws.path, 'blocked').map((b) => b.id).sort(), [4, 5, 6, 7, 8].map((n) => `${EPIC_ID}.${n}`));

  const all = bdJson(ws.path, 'list', '--all', '--limit', '0');
  const epics = all.filter((b) => b.issue_type === 'epic');
  assert.deepStrictEqual(epics.map((e) => e.id), [EPIC_ID]);
  assert.match(bdJson(ws.path, 'show', EPIC_ID)[0].description, /^Customer value: /);

  const children = all.filter((b) => b.id.startsWith(`${EPIC_ID}.`)).map((c) => bdJson(ws.path, 'show', c.id)[0]);
  assert.strictEqual(children.length, 8);
  for (const c of children) {
    assert.strictEqual(c.parent, EPIC_ID, `${c.id} is under the epic`);
    assert.ok(!(c.labels ?? []).includes('draft'), `${c.id} is not a draft`);
  }
  const criteria = children.flatMap((c) => c.acceptance_criteria.split('\n').filter((l) => l.trim()));
  assert.strictEqual(criteria.filter((l) => /^\s*(\d+\.\s*)?\[review\]/.test(l)).length, 1, 'exactly one [review] criterion');
  assert.ok(children.find((c) => c.id === README_BEAD).acceptance_criteria.includes('[review]'), 'the README piece is the [review] one');
  assert.deepStrictEqual([MERGE_BEAD, ASK_BEAD], [`${EPIC_ID}.1`, `${EPIC_ID}.3`], 'section 7 merges piece 1; section 6 asks in piece 3');
  assert.strictEqual(README_BEAD, `${EPIC_ID}.8`);
});

// bw-jewa AC4: Awareness shows the Now tab at 5:09, before anything has merged (Merge is section 7), so Done needs a landed bead.
test('Done is not empty before the first merge: a closed spec bead, outside the epic, alone, and no demo-outline (bw-jewa, bw-rzbq)', () => {
  assert.ok(LANDED_BEAD && !LANDED_BEAD.startsWith(`${EPIC_ID}.`), 'a bead of its own, not a piece of the epic');
  const landed = bdJson(ws.path, 'show', LANDED_BEAD)[0];
  assert.strictEqual(landed.status, 'closed');
  assert.ok(Date.now() - Date.parse(landed.closed_at) < 4 * 60 * 60 * 1000, `closed inside Now's 4 h Done window: ${landed.closed_at}`);
  assert.deepStrictEqual(bdJson(ws.path, 'dep', 'list', LANDED_BEAD, '--direction=up'), [], 'nothing waited on it: no unblocked line');
  const ids = bdJson(ws.path, 'list', '--all', '--limit', '0').map((b) => b.id);
  assert.ok(!ids.includes('demo-outline'), 'no demo-outline');
  assert.deepStrictEqual(ids.filter((id) => id !== EPIC_ID && !id.startsWith(`${EPIC_ID}.`)), [LANDED_BEAD], 'the landed bead is the only bead outside the epic, so the graph has no Other group');
});

test('the explainer profile caps sessions at 3 (one per root of the plan: Sling epic starts three) and records the dispatch policy as acknowledged', () => {
  const scratch = tempWorkspace('bw-explainer-profile-');
  const profile = path.join(scratch, 'profile');
  const home = path.join(scratch, 'home');
  writeExplainerProfile(profile, { home, workspace: path.join(scratch, 'bw-demo') });

  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(profile, 'User', 'settings.json'), 'utf8'))['beadweaver.lite.maxSessions'], 3);
  assert.strictEqual(JSON.parse(fs.readFileSync(require('../../../kit/hooks/lib/project-key.js').projectSettingsFile(home, require('../../../kit/hooks/lib/project-key.js').projectKey(path.join(scratch, 'bw-demo'))), 'utf8')).sessionCap, 3);
  assert.strictEqual(readGlobalState(profile)[POLICY_ACK_KEY], true);
});

test('the bead the film merges is plan-billed, and its Bill is the plan-only rows: two shares at the seeded kept rate, the tokens, no dollar Cost (bw-qwwa)', () => {
  const { billSection } = loadDecisionHtml();
  // The decision screen's Issue is bd show's JSON through bdBackend.ts toIssue, which passes metadata and notes --
  // all the Bill reads (src/dispatch/bill.ts billOf) -- through unchanged.
  const issue = bdJson(ws.path, 'show', MERGE_BEAD)[0];
  assert.strictEqual(issue.metadata.billing_mode, BILLING_MODE, 'the bead has a billing mode');
  assert.strictEqual(BILLING_MODE, 'plan', 'the film shows the plan-only Bill');
  // The cost the take's kept rate resolves to (keptRate.ts resolveCapacityCost with no learned rate): the seeded rate per period.
  const cost = Object.fromEntries(['week', 'window'].map((p) => [p, { basisCount: KEPT_RATE[p].basisCount, ownUse: 0, ownUseIntervals: 0, perMillionTokens: KEPT_RATE[p].perMillionTokens }]));
  const html = billSection(issue, cost);

  const rows = [...html.matchAll(/<span class="bill-label">([^<]*)<\/span><span class="bill-value">([^<]*)<\/span>/g)].map((m) => [m[1], m[2]]);
  const tokens = SEEDED_USAGE.input_tokens + SEEDED_USAGE.output_tokens + SEEDED_USAGE.cache_read_input_tokens + SEEDED_USAGE.cache_creation_input_tokens;
  assert.deepStrictEqual(rows.filter(([label]) => /^(Share|Cost|Tokens)/.test(label)), [
    ['Share of the week', 'about 4% (based on 5 beads)'],
    ['Share of the 5-hour window', 'about 6% (based on 5 beads)'],
    ['Tokens', tokens.toLocaleString()],
  ]);
  assert.ok(tokens > 0 && !/\$/.test(html), `no dollar figure in the Bill: ${html}`);
});
