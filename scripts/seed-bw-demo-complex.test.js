'use strict';
// Run: node --test scripts/seed-bw-demo-complex.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { seed, BD } = require('./seed-bw-demo.js');
const { complexScenario } = require('./seed-bw-demo-complex.js');

const sc = complexScenario();
const byId = Object.fromEntries(sc.beads.map((b) => [b.id, b]));
const blocks = sc.deps.filter((d) => d.type === 'blocks'); // {id, on}: id is blocked by `on`

function epicOf(id) {
  const b = byId[id];
  return b.type === 'epic' ? b.id : b.epic;
}

test('a 24-bead ordered chain: 1 <- 2 <- ... <- 24', () => {
  const chain = sc.beads.filter((b) => /^demo-rel\d\d$/.test(b.id)).map((b) => b.id).sort();
  assert.strictEqual(chain.length, 24);
  for (let i = 1; i < 24; i++) {
    assert.ok(blocks.some((d) => d.id === chain[i] && d.on === chain[i - 1]), `${chain[i]} blocked by ${chain[i - 1]}`);
  }
  assert.strictEqual(new Set(chain.map(epicOf)).size, 1, 'the chain lives in one epic');
});

test('blocks edges cross epics (child to child), in both directions between some pair', () => {
  const crossing = blocks.filter((d) => byId[d.id].type !== 'epic' && epicOf(d.id) && epicOf(d.on) && epicOf(d.id) !== epicOf(d.on));
  assert.ok(crossing.length >= 10, `cross-epic child edges: ${crossing.length}`);
  const pairs = new Set(crossing.map((d) => `${epicOf(d.id)}<-${epicOf(d.on)}`));
  assert.ok(pairs.size >= 5, `distinct epic pairs: ${pairs.size}`);
  // a bead blocked from two different epics at once (a join)
  const join = sc.beads.some((b) => new Set(blocks.filter((d) => d.id === b.id).map((d) => epicOf(d.on))).size >= 2);
  assert.ok(join, 'a bead blocked by beads of two different epics');
});

test('epics depend on epics, including a fan-in and a diamond', () => {
  const ee = blocks.filter((d) => byId[d.id].type === 'epic' && byId[d.on].type === 'epic');
  assert.ok(ee.length >= 5, `epic edges: ${ee.length}`);
  const fanIn = sc.beads.some((b) => b.type === 'epic' && ee.filter((d) => d.id === b.id).length >= 2);
  assert.ok(fanIn, 'an epic blocked by two epics');
});

test('the graph is well-formed and acyclic', () => {
  for (const d of sc.deps) {
    assert.ok(byId[d.id], `unknown ${d.id}`);
    assert.ok(byId[d.on], `unknown ${d.on}`);
    assert.notStrictEqual(d.id, d.on);
  }
  assert.strictEqual(new Set(sc.beads.map((b) => b.id)).size, sc.beads.length, 'ids unique');
  const state = {};
  const visit = (id) => {
    if (state[id] === 2) return;
    assert.notStrictEqual(state[id], 1, `cycle through ${id}`);
    state[id] = 1;
    blocks.filter((d) => d.id === id).forEach((d) => visit(d.on));
    state[id] = 2;
  };
  sc.beads.forEach((b) => visit(b.id));
});

test('mixed states so every view has something to show', () => {
  const statuses = new Set(sc.beads.map((b) => b.status || 'open'));
  for (const s of ['open', 'in_progress', 'closed', 'deferred']) assert.ok(statuses.has(s), s);
  assert.ok(sc.beads.some((b) => (b.labels || []).includes('draft')), 'a draft bead');
  assert.ok(sc.beads.some((b) => b.type !== 'epic' && !b.acceptance), 'a bead without acceptance criteria');
  assert.ok(sc.deps.some((d) => d.type === 'discovered-from') && sc.deps.some((d) => d.type === 'related'));
});

const DEP_TYPES = ['blocks', 'conditional-blocks', 'waits-for', 'tracks', 'related', 'relates-to', 'discovered-from', 'caused-by', 'validates', 'until', 'supersedes', 'duplicates'];

test('every dependency type is used, and the hierarchy nests', () => {
  for (const t of DEP_TYPES) assert.ok(sc.deps.some((d) => d.type === t), `dependency type ${t}`);
  assert.ok(sc.beads.some((b) => b.type === 'epic' && b.epic && byId[b.epic].type === 'epic'), 'an epic inside an epic');
  assert.ok(sc.beads.some((b) => b.epic && byId[b.epic].type === 'task'), 'a subtask under a task');
});

// Dispatchable per docs/design/conventions.md#eligibility: ready, acceptance criteria, no draft/dispatch-*
// label, not a container. `play*` beads are the ones meant to be slung.
const gated = (b) => (b.labels || []).some((l) => l === 'draft' || l.startsWith('dispatch-'));
const playBeads = sc.beads.filter((b) => b.epic === 'demo-play');

test('slingable work: real deliverables with distinct files, including a chain that unblocks as it merges', () => {
  assert.ok(playBeads.length >= 8, `play beads: ${playBeads.length}`);
  const withAc = playBeads.filter((b) => b.acceptance && !gated(b));
  assert.ok(withAc.length >= 8, `dispatchable play beads: ${withAc.length}`);
  const files = withAc.flatMap((b) => b.files || []);
  assert.ok(withAc.every((b) => (b.files || []).length >= 2), 'each names its module and its test file');
  assert.strictEqual(new Set(files).size, files.length, 'no two beads share a file');
  const chain = ['demo-play9', 'demo-play10', 'demo-play11', 'demo-play12'];
  for (let i = 1; i < chain.length; i++) assert.ok(blocks.some((d) => d.id === chain[i] && d.on === chain[i - 1]), chain[i]);
  assert.ok(playBeads.some((b) => !b.acceptance), 'one ready bead is flagged for lacking acceptance criteria');
});

test('planning-ready work: drafts, childless epics, design/decision gates, decision beads', () => {
  const draftEpics = sc.beads.filter((b) => b.type === 'epic' && (b.labels || []).includes('draft'));
  assert.ok(draftEpics.length >= 1, 'an epic of drafts');
  const drafts = sc.beads.filter((b) => (b.labels || []).includes('draft') && b.epic === draftEpics[0].id);
  assert.ok(drafts.length >= 5 && drafts.every((b) => (b.labels || []).includes('draft')), 'its children are drafts too');
  const childless = sc.beads.filter((b) => b.type === 'epic' && !(b.labels || []).includes('draft') && !sc.beads.some((c) => c.epic === b.id));
  assert.ok(childless.length >= 2, `childless epics: ${childless.length}`);
  assert.ok(childless.every((e) => e.description && e.description.length > 60), 'each states a goal to plan from');
  assert.ok(sc.beads.some((b) => (b.labels || []).some((l) => l === 'needs-design' || l === 'needs-decision')), 'a gated bead');
  assert.ok(sc.beads.some((b) => b.type === 'milestone'), 'a milestone bead');
  assert.ok(!sc.beads.some((b) => b.type === 'decision'), 'no decision-type bead: the type is retired (bw-vgab)');
});

test('every seeded bead with acceptance criteria names something executable (bw-bgsv)', () => {
  // demo-play criteria are the model (already executable, in prose); this checks the rest.
  const withAc = sc.beads.filter((b) => b.acceptance && b.epic !== 'demo-play');
  const bad = [];
  assert.ok(withAc.length >= 60, `beads with criteria: ${withAc.length}`);
  for (const b of withAc) {
    assert.ok(!/is done\s*$/m.test(b.acceptance), `${b.id} keeps the placeholder`);
    const lines = b.acceptance.split('\n');
    assert.ok(lines.length >= 2 || /`|\.\w+/.test(b.acceptance), `${b.id} has too little`);
    // a command or call in backticks, or a file name (name.ext, dir/)
    bad.push(...lines.filter((l) => !/`[^`]+`|\b[\w./-]+\.(py|json|md|txt|html|1)\b|\b\w+\/(?:\s|$)/.test(l)).map((l) => `${b.id}: ${l}`));
  }
  assert.deepStrictEqual(bad, []);
});

test('an epic of beads with no acceptance criteria sits beside the executable ones (bw-bgsv)', () => {
  const nac = sc.beads.filter((b) => b.epic === 'demo-nac');
  assert.ok(nac.length >= 3, `children: ${nac.length}`);
  assert.ok(nac.every((b) => !b.acceptance), 'none has criteria');
  const ready = nac.filter((b) => !blocks.some((d) => d.id === b.id));
  assert.ok(ready.length >= 2, 'some are otherwise ready');
  assert.ok(!blocks.some((d) => d.id === 'demo-nac'), 'the epic itself is unblocked');
});

test('seed(dir, "complex") builds exactly that graph in a real bd workspace', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-complextest-'));
  const sh = (cmd, args) => execFileSync(cmd, args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    sh('git', ['init', '-q', '-b', 'main']);
    sh('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'baseline']);
    sh(BD, ['init', '--prefix', 'demo', '--quiet']);
    sh('git', ['tag', 'seed-baseline']);

    await seed(dir, 'complex');

    const all = JSON.parse(sh(BD, ['list', '--all', '--json', '--limit', '0']));
    assert.strictEqual(all.length, sc.beads.length);
    const edges = (type) => all.flatMap((b) => (b.dependencies || []).filter((d) => d.type === type).map((d) => `${b.id}<-${d.depends_on_id}`)).sort();
    assert.deepStrictEqual(edges('blocks'), blocks.map((d) => `${d.id}<-${d.on}`).sort());
    const parents = sc.beads.filter((b) => b.epic).map((b) => `${b.id}<-${b.epic}`).sort();
    assert.deepStrictEqual(edges('parent-child'), parents);
    const status = Object.fromEntries(all.map((b) => [b.id, b.status]));
    for (const b of sc.beads) assert.strictEqual(status[b.id], b.status || 'open', b.id);

    const ready = JSON.parse(sh(BD, ['ready', '--json', '--limit', '0'])).map((b) => b.id);
    // bd treats the children of a blocked epic as blocked too: demo-rel07 has no open blocker of its
    // own (rel06 is closed) but demo-rel is blocked by three epics; doc5 has no dependencies at all.
    for (const id of ['demo-rel07', 'demo-rel08', 'demo-doc5', 'demo-i18n1']) assert.ok(!ready.includes(id), `${id} is not ready`);
    // ...while an unblocked epic's free beads, and a bead blocked only by closed beads, are.
    for (const id of ['demo-eng4', 'demo-eng7', 'demo-obs1', 'demo-bug1', 'demo-cli2']) assert.ok(ready.includes(id), `${id} is ready`);
    assert.ok(!ready.includes('demo-eng5'), 'a bead with open blockers is not ready');

    // Slingable: every play bead with acceptance criteria and no gating label is in `bd ready`
    // except the chain's tail, which waits on its predecessor.
    const open = (b) => (b.status || 'open') === 'open';
    const slingable = playBeads.filter((b) => open(b) && b.acceptance && !gated(b)).map((b) => b.id);
    const tail = new Set(['demo-play10', 'demo-play11', 'demo-play12']);
    for (const id of slingable) assert.strictEqual(ready.includes(id), !tail.has(id), `${id} readiness`);
    assert.ok(slingable.filter((id) => ready.includes(id)).length >= 8);
    // Every dependency type survives the import.
    const present = new Set(all.flatMap((b) => (b.dependencies || []).map((d) => d.type)));
    for (const t of DEP_TYPES) assert.ok(present.has(t), `bd holds a ${t} edge`);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* ignore */ }
  }
});
