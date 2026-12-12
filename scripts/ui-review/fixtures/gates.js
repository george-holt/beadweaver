'use strict';
/**
 * Named fixtures for the Gates page (bw-gvea), as data, so the review window (bw-uhav) can put Gates into any state a
 * reviewer needs. Spec: docs/design/gates.md; page: src/views/gatesHtml.ts.
 *
 * A fixture is:
 *   globalSettings   written to <home>/settings.json
 *   projectSettings  written to <home>/projects/<workspace-name>.json (the local layer)
 *   teamSettings     landed on refs/beadweaver/main with git plumbing (the repo layer; the working tree is untouched)
 *   beads            an optional small seed ({id, title, type, footprint}) for the caller to create with bd; applyFixture
 *                    is standalone and creates none
 *   expect           the effective policy it should produce: `modes` (gate -> mode, what scripts/gates/show.js prints) and
 *                    `lines` (substrings `bw settings show` prints: entries, locks, areas, warnings, each with its layer)
 *   story            what the reviewer should see on the page and why
 * A layer given as a string is written verbatim (that is how a fixture breaks a file).
 *
 *   applyFixture(workspace, home, name) -> the fixture; throws unless workspace and home are inside the temp root.
 *   The workspace must already be a git repo when the fixture has teamSettings.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeJson, landTeamSettings } = require('./settingsLayers.js');

const human = (mode, when) => ({ type: 'human', mode, ...(when ? { when } : {}) });

const LONG_AREAS = [
  'authentication-and-session-management-internals',
  'database-migrations-and-schema-evolution-tooling',
  'continuous-integration-pipeline-configuration-files',
  'customer-facing-documentation-and-onboarding-guides',
  'payments-reconciliation-and-ledger-export-services',
  'observability-dashboards-alerts-and-runbook-automation',
  'internationalisation-and-localisation-message-catalogues',
  'accessibility-conformance-test-suites-and-audit-evidence',
];

const FIXTURES = {
  defaults: {
    story: 'No settings anywhere. Every gate shows the built-in default (Plan and Merge: approval before; Launch and After merge: automatic), each labelled "built-in default", no Locked chip and no ignored layers.',
    expect: {
      modes: { plan: 'human-before', launch: 'automatic', merge: 'human-before', afterMerge: 'automatic', close: 'human-before' },
      lines: ['areas  {}  (default)'],
    },
  },

  'three-layers': {
    story: 'The three layers at once (bw-uvke.5). The user layer sets a Launch check, the local file sets Plan to review after, and the project sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (user, local, project); Plan reads review after from local because the project did not lock it, and Merge is Locked.',
    globalSettings: { gates: { launch: { entries: [{ type: 'check', mode: 'human-before' }] } } },
    projectSettings: { gates: { plan: { entries: [human('human-after')] } } },
    teamSettings: {
      areas: { 'kit-hooks': ['kit/hooks/'] },
      gates: {
        plan: { entries: [human('human-before')] },
        merge: {
          lock: { minimum: 'human-before' },
          entries: [human('human-before'), { type: 'ai-review', mode: 'human-before', when: { areas: ['kit-hooks'] } }],
        },
      },
    },
    expect: {
      modes: { plan: 'human-after', launch: 'human-before', merge: 'human-before', afterMerge: 'automatic', close: 'human-before' },
      lines: ['gates.launch  check human-before  (user)', 'gates.plan  human human-after  (local)', 'gates.merge.lock  human-before  (project)', 'areas.kit-hooks  ["kit/hooks/"]  (project)'],
    },
  },

  'merge-locked': {
    story: 'The project locks Merge at approval before. The user and local files both try to loosen Merge to automatic; the page shows the gate Locked with a padlock, says no layer can go below the floor, and lists both loosening layers as ignored with the reason "it is looser than the project’s lock, which is approval before".',
    globalSettings: { gates: { merge: { entries: [human('automatic')] } } },
    projectSettings: { gates: { merge: { entries: [human('sampled')].map((e) => ({ ...e, sample: 5 })) } } },
    teamSettings: { gates: { merge: { lock: { minimum: 'human-before' }, entries: [human('human-before')] } } },
    expect: {
      modes: { plan: 'human-before', launch: 'automatic', merge: 'human-before', afterMerge: 'automatic', close: 'human-before' },
      lines: ['gates.merge.lock  human-before  (project)', 'gates.merge  human human-before  (project)', 'warning: gates.merge: local ignored'],
    },
  },

  'area-rule': {
    story: 'One rule applies to one area. The project defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.',
    teamSettings: {
      areas: { 'kit-hooks': ['kit/hooks/'], docs: ['docs/'] },
      gates: { merge: { entries: [human('human-before'), { type: 'ai-review', mode: 'human-after', when: { areas: ['kit-hooks'] } }] } },
    },
    beads: [
      { id: 'fx-kit', title: 'Make the commit hook reject empty messages', type: 'task', footprint: ['kit/hooks/**'] },
      { id: 'fx-docs', title: 'Fix a typo in the install guide', type: 'bug', footprint: ['docs/**'] },
    ],
    expect: {
      modes: { plan: 'human-before', launch: 'automatic', merge: 'human-before', afterMerge: 'automatic', close: 'human-before' },
      lines: ['gates.merge  human human-before  (project)', 'areas.kit-hooks  ["kit/hooks/"]  (project)', 'areas.docs  ["docs/"]  (project)'],
    },
  },

  'invalid-settings': {
    story: 'Two layers that cannot be used. The user file is not JSON at all and the local file names a mode that does not exist. The page still draws every gate, from the built-in default, and says which layers it could not read or ignored, and why, instead of failing or showing nothing.',
    globalSettings: '{ "gates": { "merge": ',
    projectSettings: { gates: { merge: { entries: [{ type: 'human', mode: 'sometimes' }] } } },
    expect: {
      modes: { plan: 'human-before', launch: 'automatic', merge: 'human-before', afterMerge: 'automatic', close: 'human-before' },
      lines: ['warning:'],
    },
  },

  'long-names': {
    story: 'Layout stress. Eight areas with very long names and a Merge gate with one rule per area plus several checks. Names must wrap or truncate inside the page without horizontal scrolling or overlapping the layer chips, and the scope picker must stay usable with this many areas.',
    teamSettings: {
      areas: Object.fromEntries(LONG_AREAS.map((n) => [n, [`src/${n}/`]])),
      gates: {
        merge: {
          entries: [
            human('human-before'),
            { type: 'check', check: 'unit-tests-for-the-whole-extension-host-suite', mode: 'automatic' },
            { type: 'check', check: 'script-tests-and-linters-and-formatters', mode: 'automatic' },
            ...LONG_AREAS.map((n) => human('human-before', { areas: [n] })),
          ],
        },
      },
    },
    expect: {
      modes: { plan: 'human-before', launch: 'automatic', merge: 'human-before', afterMerge: 'automatic', close: 'human-before' },
      lines: LONG_AREAS.map((n) => `areas.${n}  ["src/${n}/"]  (project)`),
    },
  },
};

/** Resolves through the deepest existing ancestor, so a symlink or `..` cannot lead outside the root. */
function realTarget(p) {
  const abs = path.resolve(p);
  const rest = [];
  let cur = abs;
  while (!fs.existsSync(cur)) {
    rest.unshift(path.basename(cur));
    const up = path.dirname(cur);
    if (up === cur) { break; }
    cur = up;
  }
  return path.join(fs.existsSync(cur) ? fs.realpathSync(cur) : cur, ...rest);
}

function assertInTempRoot(label, target) {
  const root = fs.realpathSync(os.tmpdir());
  const real = realTarget(target);
  const rel = path.relative(root, real);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`refusing to apply a fixture: the ${label} ${target} is outside the temp root ${root}`);
  }
}

function applyFixture(workspace, home, name) {
  const fixture = FIXTURES[name];
  if (!fixture) { throw new Error(`unknown fixture "${name}" (have: ${Object.keys(FIXTURES).join(', ')})`); }
  assertInTempRoot('workspace', workspace);
  assertInTempRoot('home', home);
  if (fixture.globalSettings !== undefined) { writeJson(path.join(home, 'settings.json'), fixture.globalSettings); }
  if (fixture.projectSettings !== undefined) { const projectKeys = require('../../../kit/hooks/lib/project-key.js'); writeJson(projectKeys.projectSettingsFile(home, projectKeys.projectKey(realTarget(workspace))), fixture.projectSettings); } // the real path: bw hashes it, and macOS names a temp folder /var/... for /private/var/... (bw-fuyk)
  if (fixture.teamSettings !== undefined) { landTeamSettings(workspace, fixture.teamSettings, `team gate settings (fixture ${name})`); }
  return fixture;
}

module.exports = { FIXTURES, applyFixture };
