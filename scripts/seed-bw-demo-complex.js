'use strict';
// The "complex" bw-demo scenario (bw-hywc): a large dependency graph for exercising the graph,
// epic and queue views. Shapes are modelled on the machineTranslate beads in jastudy (908 beads:
// blocks chains up to 11 deep, ~190 cross-epic blocks edges beside ~220 within-epic ones, epics
// of 16-52 children, discovered-from/related links). The content is fiction around the greet app
// — these beads are structure fixtures, not work to dispatch (the basic scenario is for that).
//
// complexScenario() -> { beads, deps }
//   beads: { id, title, type, epic?, status?, priority, labels?, acceptance? }  (status default open)
//   deps:  { id, on, type }  — `id` depends on `on`: for 'blocks', `on` must finish first.
// Parent/child is the `epic` field, not a dep entry.

const P = 'demo-';

function complexScenario() {
  const beads = [];
  const deps = [];
  const epic = (key, title) => beads.push({ id: P + key, title, type: 'epic', priority: '1' });
  const add = (key, epicKey, title, o = {}) =>
    beads.push({ id: P + key, title, type: o.type || 'task', epic: epicKey ? P + epicKey : undefined, status: o.status, priority: o.priority || '2', labels: o.labels, acceptance: o.noAc ? undefined : `1. ${title} is done` });
  const blocks = (key, ...onKeys) => onKeys.forEach((k) => deps.push({ id: P + key, on: P + k, type: 'blocks' }));
  const link = (type, key, onKey) => deps.push({ id: P + key, on: P + onKey, type });

  // ---- Epics and the dependencies between them: ENG -> I18N, DOC -> REL (a diamond), CLI -> REL.
  epic('eng', 'Greeting engine');
  epic('i18n', 'Localisation');
  epic('cli', 'CLI polish');
  epic('doc', 'Documentation');
  epic('rel', 'Release ladder');
  epic('obs', 'Observability');
  blocks('i18n', 'eng');
  blocks('doc', 'eng');
  blocks('rel', 'i18n', 'cli', 'doc'); // fan-in: three epics gate the release

  // ---- ENG: fan-out from eng1, fan-in at eng5, then a tail.
  add('eng1', 'eng', 'Define the greeting data model', { status: 'closed' });
  add('eng2', 'eng', 'Template renderer', { status: 'closed' });
  add('eng3', 'eng', 'Name normalisation', { status: 'in_progress' });
  add('eng4', 'eng', 'Honorific rules', { labels: ['dispatch-needs-input'] });
  add('eng5', 'eng', 'Time-of-day greetings');
  add('eng6', 'eng', 'Greeting cache');
  add('eng7', 'eng', 'Profile greeting benchmarks'); // free-standing, ready
  add('eng8', 'eng', 'Remove the legacy greet() shim');
  blocks('eng2', 'eng1'); blocks('eng3', 'eng1'); blocks('eng4', 'eng1');
  blocks('eng5', 'eng3', 'eng4');
  blocks('eng6', 'eng5');
  blocks('eng8', 'eng6');

  // ---- I18N: children lean on ENG children (cross-epic), one is a join of two epics.
  add('i18n1', 'i18n', 'Message catalog format');
  add('i18n2', 'i18n', 'Locale detection');
  add('i18n3', 'i18n', 'Plural and gender forms');
  add('i18n4', 'i18n', 'Right-to-left rendering');
  add('i18n5', 'i18n', 'Translation review workflow');
  add('i18n6', 'i18n', 'Locale fallback chain');
  add('i18n7', 'i18n', 'Ship the locale packs');
  blocks('i18n1', 'eng2');
  blocks('i18n2', 'i18n1');
  blocks('i18n3', 'i18n2', 'eng4'); // join: i18n + eng
  blocks('i18n4', 'i18n2');
  blocks('i18n5', 'i18n3');
  blocks('i18n6', 'i18n2', 'eng5');
  blocks('i18n7', 'i18n4', 'i18n5', 'i18n6');

  // ---- CLI: a closed head, a draft, a deferred bead with no acceptance criteria, a cross-epic join.
  add('cli1', 'cli', 'Argument parser rewrite', { status: 'closed' });
  add('cli2', 'cli', 'The --shout flag');
  add('cli3', 'cli', 'The --lang flag');
  add('cli4', 'cli', 'Colour output', { labels: ['draft'] });
  add('cli5', 'cli', 'Shell completions');
  add('cli6', 'cli', 'Interactive mode', { status: 'deferred', noAc: true });
  blocks('cli2', 'cli1'); blocks('cli3', 'cli1', 'i18n1'); blocks('cli4', 'cli1');
  blocks('cli5', 'cli2', 'cli3');

  // ---- DOC.
  add('doc1', 'doc', 'API reference');
  add('doc2', 'doc', 'Localisation guide');
  add('doc3', 'doc', 'CLI man page');
  add('doc4', 'doc', 'Migration guide');
  add('doc5', 'doc', 'Contributor guide', { noAc: true }); // ready, but flagged: no acceptance criteria
  add('doc6', 'doc', 'Build the docs site');
  blocks('doc1', 'eng1'); blocks('doc2', 'i18n3'); blocks('doc3', 'cli5'); blocks('doc4', 'eng8');
  blocks('doc6', 'doc1', 'doc2', 'doc3', 'doc4');

  // ---- REL: the 24-step ladder, 1 <- 2 <- ... <- 24; steps 1-6 done, 7 is the live frontier.
  const steps = [
    'Freeze the feature branch', 'Bump the version', 'Update the changelog', 'Run unit tests',
    'Run integration tests', 'Lint and type-check', 'Build the sdist', 'Build the wheel',
    'Smoke-test the wheel', 'Sign the artifacts', 'Generate the SBOM', 'Verify the locale packs',
    'Build the docs', 'Stage to the test index', 'Install from the test index', 'Run the platform matrix',
    'Security scan', 'Performance regression check', 'Write the release notes', 'Tag the release',
    'Publish to the index', 'Verify the published install', 'Announce the release', 'Post-release retro',
  ];
  steps.forEach((title, i) => {
    const n = String(i + 1).padStart(2, '0');
    add('rel' + n, 'rel', title, { status: i < 6 ? 'closed' : undefined });
    if (i > 0) blocks('rel' + n, 'rel' + String(i).padStart(2, '0'));
  });
  blocks('rel12', 'i18n7'); // the ladder reaches into other epics
  blocks('rel13', 'doc6');
  blocks('rel18', 'eng7');

  // ---- OBS: an epic with no epic-level dependencies — a plain, mostly ready, small graph.
  add('obs1', 'obs', 'Structured logging');
  add('obs2', 'obs', 'Greeting metrics');
  add('obs3', 'obs', 'Trace greeting latency');
  add('obs4', 'obs', 'Dashboard');
  add('obs5', 'obs', 'Alert thresholds');
  blocks('obs2', 'obs1'); blocks('obs3', 'obs1'); blocks('obs4', 'obs2', 'obs3'); blocks('obs5', 'obs4');
  link('related', 'obs3', 'eng7');

  // ---- No epic: found-along-the-way beads and non-blocking links.
  add('bug1', null, 'Crash on an empty name', { type: 'bug', priority: '0' });
  add('bug2', null, 'Greeting cache returns a stale entry', { type: 'bug' });
  add('spike1', null, 'Evaluate the ICU message format', { type: 'spike', status: 'closed' });
  link('discovered-from', 'bug1', 'eng3');
  link('discovered-from', 'bug2', 'eng5');
  blocks('bug2', 'eng6');
  link('related', 'spike1', 'i18n1');

  return { beads, deps };
}

module.exports = { complexScenario };
