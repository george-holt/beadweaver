#!/usr/bin/env node
'use strict';

/*
 * The "finished work lands without reruns that cannot catch anything, and busy machines batch" demo (bw-unfy.9).
 *
 *   npm run demo:rerun-policy
 *
 * Everything runs in a disposable temp directory: its own git repos and bare origins, its own BEADWEAVER_HOME (machine.json,
 * projects/<name>.json), its own test-slot directory and runs.jsonl. Never bw-demo, a real repo, ~/.beadweaver or the live
 * bead store (docs/testing.md). The merge queue, batch, test-slot script and the cockpit's "why waiting" text are the real
 * modules from out/; the one stand-in is the gate command (`node gate.js`, a fixed pause that logs one runs.jsonl line, in
 * place of a multi-minute `npm test`). Wall-clock times in the table are therefore this demo's, not a real suite's.
 *
 * Five scenes, each a real queue pass sampled four times a second and replayed as frames:
 *   1 tree unchanged  -- queueRerun always vs whenChanged, one bead whose rebased tree is the tree verify passed
 *   2 busy machine    -- both slots held by sessions, three beads: one at a time vs one batch (mergeBatchSize 3)
 *   3 idle machine    -- one bead, mergeBatchSize 3, lands at once
 *   4 testPriority    -- a session and the queue wait for the same slot: sessions vs merging decides who gets it
 *   5 numbers         -- the table, from runs.jsonl, by scripts/demo/rerun-policy-table.js
 * Writes docs/demos/bw-unfy/ (screenshots/, recording.mp4 or .gif, runs.jsonl, the README table).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'docs', 'demos', 'bw-unfy');
const GATE_MS = 3000; // the stand-in for a test suite's duration
const HOLD_MS = 4000; // how long the other sessions keep the slots

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const req = (rel) => require(path.join(ROOT, 'out', rel));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) throw new Error('no Chrome or Edge found for screenshots (set CHROME_PATH)');
  return found;
}

// ---- disposable repo ----

function setupRepo(root, name) {
  const origin = path.join(root, `${name}-origin.git`);
  const repo = path.join(root, name);
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', repo);
  git(repo, 'config', 'user.name', 'Demo');
  git(repo, 'config', 'user.email', 'demo@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'remote', 'add', 'origin', origin);
  fs.writeFileSync(path.join(repo, 'README.md'), 'disposable demo repo\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'initial');
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n');
  return repo;
}

function addBead(repo, id, verified) {
  const wt = path.join(repo, '.beads', 'worktrees', id);
  git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, 'main');
  fs.writeFileSync(path.join(wt, `${id}.txt`), `work of ${id}\n`);
  git(wt, 'add', '.');
  git(wt, 'commit', '-q', '-m', `work of ${id}`);
  git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
  // What verify records when it passes the tree: the bead branch's tree (main has not moved, so the rebased tree is the same).
  return { id, wt, tree: verified ? git(repo, 'rev-parse', `bead/${id}^{tree}`) : undefined };
}

// ---- one observed scene ----

/**
 * Runs `drive(ctx)` while sampling the machine four times a second: each bead's state, the two slots, and the cockpit's
 * "why waiting" line for every run in the slot queue. Returns the samples, each a self-contained frame model.
 */
async function observe({ title, settings, caption, beadIds, drive, ctx }) {
  const slotMod = require(path.join(ROOT, 'scripts', 'test-slot.js'));
  const { testSlotWaitView } = req('views/testSlotWaitView.js');
  const states = new Map(beadIds.map((id) => [id, 'Ready to merge']));
  const log = [];
  const samples = [];
  const t0 = Date.now();
  const note = (line) => log.push(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${line}`);
  ctx.note = note;
  ctx.states = states;
  const dir = slotMod.slotDir();
  let stop = false;

  const snapshot = () => {
    const slots = [0, 1].map((n) => {
      try {
        const e = JSON.parse(fs.readFileSync(path.join(dir, `slot-${n}.lock`), 'utf8'));
        return e.class === 'queue' ? 'merge queue' : e.project === ctx.project ? 'a session here' : 'a session elsewhere';
      } catch {
        return 'free';
      }
    });
    const running = new Set();
    for (const f of fs.readdirSync(ctx.markers)) {
      for (const b of JSON.parse(fs.readFileSync(path.join(ctx.markers, f), 'utf8')).beads) running.add(b);
    }
    const waits = [];
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith('wait-')) : []) {
      try {
        const e = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        const group = slotMod.classGroup(e.class);
        waits.push({ who: group === 'merging' ? 'merge queue' : 'a session here', line: testSlotWaitView({ group, priority: slotMod.projectPriority(process.env, e.project), since: Date.parse(e.at) }), group });
      } catch {
        /* a wait file removed mid-read */
      }
    }
    const queueWaiting = waits.some((w) => w.group === 'merging');
    const beads = [...states].map(([id, s]) => {
      if (s === 'Merged' || s.startsWith('Rerun skipped')) return { id, state: s };
      if (running.has(id)) return { id, state: `Tests running${running.size > 1 ? ` (batch of ${running.size})` : ''}` };
      if (queueWaiting && s === 'Ready to merge') return { id, state: 'Waiting for a test slot' };
      return { id, state: s };
    });
    return { t: Date.now() - t0, title, settings, caption, beads, slots, waits, log: log.slice(-6) };
  };

  const poll = (async () => {
    while (!stop) {
      samples.push(snapshot());
      await sleep(250);
    }
  })();
  note('Ready to merge: the queue starts its pass');
  try {
    await drive(ctx);
  } finally {
    await sleep(500);
    stop = true;
    await poll;
    samples.push(snapshot());
  }
  return samples;
}

// ---- the queue, assembled the way extension.ts does ----

function makeQueue(ctx, { beads, queueRerun, batchSize }) {
  const { MergeQueue } = req('dispatch/mergeQueue.js');
  const { MergeBatch } = req('dispatch/mergeBatch.js');
  const { gitQueueGit, gitBatchGit } = req('dispatch/mergeGit.js');
  const { gitVerifyWorkspace } = req('dispatch/verifyWorkspace.js');
  const { memoryBackend, queuedBead } = req('test/fakes/memoryBackend.js');
  const { META_VERIFY } = req('dispatch/conventions.js');
  const { appendSkippedRun } = req('dispatch/testRuns.js');
  const { acquireQueueSlot } = req('dispatch/queueSlot.js');
  const issues = beads.map((b) => {
    const i = queuedBead(b.id, b.wt);
    if (b.tree) i.metadata[META_VERIFY] = JSON.stringify({ verifiedTree: b.tree });
    return i;
  });
  const backend = memoryBackend(issues);
  const commands = [`node "${ctx.gate}" ${GATE_MS}`];
  const workspaceFor = (issue, runTag) => gitVerifyWorkspace(String(issue.metadata.git_worktree_path), { beadId: issue.id, runTag });
  const queue = new MergeQueue({
    backend,
    git: gitQueueGit(ctx.repo),
    workspaceFor,
    commands,
    queueRerun: () => queueRerun,
    batchSize: () => batchSize,
    recordSkippedRun: (e) => appendSkippedRun(e, { logFile: ctx.runsLog }),
    events: {
      record: async (id, e) => {
        if (e.kind === 'state' && e.cause === 'rerun-skipped') {
          ctx.states.set(id, 'Rerun skipped: the rebased tree is the tree verify already passed');
          ctx.note(`${id}: rerun skipped, the rebased tree is the tree verify already passed`);
        }
      },
    },
    acquireSlot: async () => {
      ctx.note('merge queue: waiting for a test slot');
      const slot = await acquireQueueSlot(ctx.repo);
      ctx.note('merge queue: got a test slot');
      return slot;
    },
    batch: {
      process: (batchIssues, env) =>
        new MergeBatch({ backend, git: gitBatchGit(ctx.repo), workspaceFor: (i) => gitVerifyWorkspace(String(i.metadata.git_worktree_path), { beadId: i.id }), commands }).process(batchIssues, env),
    },
  });
  return { queue, backend, issues };
}

/** Runs the pass, noting each bead's merge the moment its bead closes, and records one demo-landing line per bead. */
async function runPass(ctx, scene, variant, title, cfg) {
  const { queue, backend, issues } = makeQueue(ctx, cfg);
  const readyAt = new Date();
  const merged = new Map();
  const watcher = (async () => {
    while (merged.size < cfg.beads.length && !ctx.done) {
      for (const [id, i] of backend.all) {
        if (i.status === 'closed' && !merged.has(id)) {
          merged.set(id, new Date());
          ctx.states.set(id, 'Merged');
          ctx.note(`${id}: Merged`);
        }
      }
      await sleep(100);
    }
  })();
  const outcomes = await queue.process([...backend.all.values()]);
  await sleep(150);
  ctx.done = true;
  await watcher;
  ctx.done = false;
  const bad = outcomes.filter((o) => o.kind !== 'merged');
  if (bad.length) throw new Error(`scene ${scene}/${variant}: ${JSON.stringify(bad)}`);
  for (const { id } of issues) {
    fs.appendFileSync(ctx.runsLog, `${JSON.stringify({ at: (merged.get(id) ?? new Date()).toISOString(), tier: 'demo-landing', scene, title, variant, bead: id, readyAt: readyAt.toISOString(), mergedAt: (merged.get(id) ?? new Date()).toISOString() })}\n`);
  }
}

// ---- frames ----

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function frameHtml(f) {
  const pill = (s) => {
    const c = s === 'Merged' ? '#2ea043' : s.startsWith('Rerun skipped') ? '#1f9d8f' : s.startsWith('Tests running') ? '#d29922' : s.startsWith('Waiting') ? '#db6d28' : '#6e7681';
    return `<span style="background:${c};color:#fff;border-radius:10px;padding:2px 10px;font-size:13px">${esc(s)}</span>`;
  };
  const slot = (s, n) => `<div style="flex:1;border:1px solid #30363d;border-radius:6px;padding:10px;text-align:center;background:${s === 'free' ? '#0d1117' : s === 'merge queue' ? '#1b3a5c' : '#3d2a14'}"><div style="color:#8b949e;font-size:12px">slot ${n}</div><div style="font-size:15px">${esc(s)}</div></div>`;
  return `<!doctype html><meta charset=utf-8><body style="margin:0;background:#0d1117;color:#e6edf3;font:15px 'Segoe UI',system-ui,sans-serif;width:1100px;height:620px;overflow:hidden">
<div style="padding:18px 28px 8px"><div style="font-size:22px;font-weight:600">${esc(f.title)}</div><div style="color:#8b949e;margin-top:4px;font:13px Consolas,monospace">${esc(f.settings)}</div></div>
<div style="display:flex;gap:24px;padding:8px 28px">
<div style="flex:3"><div style="color:#8b949e;font-size:12px;margin-bottom:6px">BEADS</div>${f.beads.map((b) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border:1px solid #30363d;border-radius:6px;margin-bottom:6px;background:#161b22"><span style="font-family:Consolas,monospace">${esc(b.id)}</span>${pill(b.state)}</div>`).join('')}</div>
<div style="flex:2"><div style="color:#8b949e;font-size:12px;margin-bottom:6px">THIS MACHINE'S TEST SLOTS</div><div style="display:flex;gap:8px">${f.slots.map((s, i) => slot(s, i + 1)).join('')}</div>
${f.waits.map((w) => `<div style="margin-top:8px;padding:8px 10px;border-left:3px solid #db6d28;background:#161b22;font-size:13px"><b>${esc(w.who)}</b>: ${esc(w.line)}</div>`).join('')}</div></div>
<div style="padding:6px 28px"><div style="color:#8b949e;font-size:12px;margin-bottom:4px">LOG</div><pre style="margin:0;background:#010409;border:1px solid #30363d;border-radius:6px;padding:10px;font:13px Consolas,monospace;height:116px;overflow:hidden">${esc(f.log.join('\n'))}</pre></div>
<div style="position:absolute;bottom:0;left:0;right:0;padding:12px 28px;background:#1f6feb;font-size:17px">${esc(f.caption)}</div></body>`;
}

function shoot(chrome, html, png, tmp) {
  const file = path.join(tmp, `f-${path.basename(png)}.html`);
  fs.writeFileSync(file, html);
  const r = spawnSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1100,620', `--screenshot=${png}`, `--user-data-dir=${path.join(tmp, 'chrome-profile')}`, `file:///${file.replace(/\\/g, '/')}`], { stdio: 'ignore' });
  if (!fs.existsSync(png)) throw new Error(`screenshot failed for ${png} (exit ${r.status})`);
}

/** At most `max` distinct frames of a scene's samples, always its first and last. */
function pick(samples, max) {
  const key = (s) => JSON.stringify([s.beads, s.slots, s.waits.map((w) => w.line), s.log.length]);
  const distinct = samples.filter((s, i) => i === 0 || key(s) !== key(samples[i - 1]));
  if (distinct.length <= max) return distinct;
  const out = [];
  for (let i = 0; i < max; i++) out.push(distinct[Math.round((i * (distinct.length - 1)) / (max - 1))]);
  return out;
}

// ---- main ----

async function main() {
  const root = require('../temp-workspace.js').tempWorkspace('bw-rerun-demo-');
  const home = path.join(root, 'home');
  const markers = path.join(root, 'markers');
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  fs.mkdirSync(markers);
  fs.writeFileSync(path.join(home, 'machine.json'), JSON.stringify({ testSlots: 2 }));
  const runsLog = path.join(root, 'runs.jsonl');
  Object.assign(process.env, { BEADWEAVER_HOME: home, BW_TEST_SLOT_DIR: path.join(root, 'slots'), BW_RUN_LOG_FILE: runsLog, BW_TEST_SLOT_POLL_MS: '200', DEMO_MARKERS: markers });
  for (const k of ['BW_RUN_SOURCE', 'BW_RUN_BEADS', 'BW_RUN_SCOPE', 'BW_TEST_SLOT_CLASS', 'BW_TEST_SLOT_HELD', 'BW_TEST_SLOT_PROJECT']) delete process.env[k];

  const gate = path.join(root, 'gate.js').replace(/\\/g, '/');
  fs.writeFileSync(
    gate,
    `const fs=require('fs'),path=require('path');
const { appendRun } = require(${JSON.stringify(path.join(ROOT, 'scripts', 'test-log.js'))});
const marker = path.join(process.env.DEMO_MARKERS, 'gate-' + process.pid + '.json');
fs.writeFileSync(marker, JSON.stringify({ beads: (process.env.BW_RUN_BEADS || '').split(',').filter(Boolean) }));
const t0 = Date.now();
setTimeout(() => { fs.rmSync(marker, { force: true }); appendRun({ tier: 'unit', command: 'npm test', passed: 1200, durationMs: Date.now() - t0 }); }, Number(process.argv[2]));
`,
  );

  const slotMod = require(path.join(ROOT, 'scripts', 'test-slot.js'));
  const chrome = findChrome();
  const frames = path.join(root, 'frames');
  fs.mkdirSync(frames);
  fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
  for (const f of fs.readdirSync(path.join(OUT, 'screenshots'))) fs.rmSync(path.join(OUT, 'screenshots', f));

  const scenes = [];
  const holdElsewhere = () => slotMod.acquire({ env: { ...process.env, BW_TEST_SLOT_PROJECT: 'another-project' }, cwd: root, log: () => undefined });
  let n = 0;
  const run = async (key, title, settings, caption, cfgBeads, setup, body) => {
    const repo = setupRepo(root, `repo-${++n}`);
    const beads = cfgBeads(repo);
    const ctx = { repo, gate, markers, runsLog, project: slotMod.projectOf({ cwd: repo }) };
    scenes.push({ key, samples: await observe({ title, settings, caption, beadIds: beads.map((b) => b.id), ctx, drive: () => body(ctx, beads, setup) }) });
  };
  const setPriority = (project, testPriority) => {
    const file = require('../../kit/hooks/lib/project-key.js').projectSettingsFile(home, project);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ testPriority }));
  };

  // Scene 1: tree unchanged.
  for (const [variant, mode, id] of [['before', 'always', 'bw-s1-before'], ['after', 'whenChanged', 'bw-s1-after']]) {
    await run(`1-${variant}`, `1. A bead whose tree is unchanged (${variant === 'before' ? 'before' : 'after'})`, `queueRerun: ${mode} · mergeBatchSize: 1 · idle machine`,
      mode === 'always' ? 'Verify already passed this exact tree, yet the queue runs the whole suite again.' : 'Same tree as verify passed: the rerun is skipped and the bead lands at once.',
      (repo) => [addBead(repo, id, true)], undefined,
      (ctx, beads) => runPass(ctx, 1, variant, 'Tree unchanged', { beads, queueRerun: mode, batchSize: 1 }));
  }

  // Scene 2: a busy machine.
  for (const [variant, size, ids] of [['before', 1, ['bw-s2b-1', 'bw-s2b-2', 'bw-s2b-3']], ['after', 3, ['bw-s2a-1', 'bw-s2a-2', 'bw-s2a-3']]]) {
    await run(`2-${variant}`, `2. Two sessions hold both slots; three beads are ready (${variant})`, `queueRerun: whenChanged · mergeBatchSize: ${size}`,
      size === 1 ? 'Each bead is checked on its own, one after another.' : 'The queue forms the batch when the slot is granted: three beads, one check.',
      (repo) => ids.map((id) => addBead(repo, id, false)), undefined,
      async (ctx, beads) => {
        const a = await holdElsewhere();
        const b = await holdElsewhere();
        ctx.note('two sessions elsewhere hold both test slots');
        setTimeout(() => { a.release(); ctx.note('one session finishes: a slot frees'); }, HOLD_MS);
        try {
          await runPass(ctx, 2, variant, 'Busy machine, three beads', { beads, queueRerun: 'whenChanged', batchSize: size });
        } finally {
          a.release();
          b.release();
        }
      });
  }

  // Scene 3: an idle machine.
  await run('3-after', '3. An idle machine, one bead ready', 'queueRerun: whenChanged · mergeBatchSize: 3',
    'No other test is running: the single bead lands at once; nothing waits to fill a batch.',
    (repo) => [addBead(repo, 'bw-s3-1', false)], undefined,
    (ctx, beads) => runPass(ctx, 3, 'after', 'Idle machine, one bead', { beads, queueRerun: 'whenChanged', batchSize: 3 }));

  // Scene 4: testPriority decides who gets the next slot.
  for (const [variant, priority] of [['before', 'sessions'], ['after', 'merging']]) {
    await run(`4-${variant}`, `4. testPriority: ${priority}`, `testPriority: ${priority} · queueRerun: always · both slots held elsewhere`,
      priority === 'sessions' ? 'A session has waited longer and sessions have priority: it takes the freed slot, the merge waits.' : 'Merges have priority: the queue takes the freed slot first, though the session waited longer.',
      (repo) => [addBead(repo, `bw-s4-${priority}`, false)], undefined,
      async (ctx, beads) => {
        setPriority(ctx.project, priority);
        const a = await holdElsewhere();
        const b = await holdElsewhere();
        ctx.note('both test slots are held by sessions elsewhere');
        const session = slotMod.acquire({ env: { ...process.env }, cwd: ctx.repo, log: () => undefined }).then(async (s) => {
          ctx.note('your session: got a test slot, running tests');
          await sleep(GATE_MS);
          s.release();
          ctx.note('your session: tests finished, slot released');
        });
        await sleep(700);
        setTimeout(() => { a.release(); ctx.note('a slot frees'); }, HOLD_MS);
        try {
          await runPass(ctx, 4, variant, `testPriority ${priority}`, { beads, queueRerun: 'always', batchSize: 1 });
          await session;
        } finally {
          a.release();
          b.release();
        }
      });
  }

  // Frames, screenshots, recording.
  const tmp = path.join(root, 'shots');
  fs.mkdirSync(tmp);
  let k = 0;
  for (const s of scenes) {
    const chosen = pick(s.samples, 6);
    for (const f of chosen) shoot(chrome, frameHtml(f), path.join(frames, `${String(++k).padStart(5, '0')}.png`), tmp);
    const last = s.samples[s.samples.length - 1];
    const keyFrame = s.samples.find((f) => f.beads.some((b) => b.state.startsWith('Waiting') || b.state.startsWith('Tests running'))) ?? last;
    shoot(chrome, frameHtml(keyFrame), path.join(OUT, 'screenshots', `scene-${s.key}-during.png`), tmp);
    shoot(chrome, frameHtml(last), path.join(OUT, 'screenshots', `scene-${s.key}-end.png`), tmp);
  }

  // Scene 5: the numbers.
  fs.copyFileSync(runsLog, path.join(OUT, 'runs.jsonl'));
  const { summarise, readLines, render } = require('./rerun-policy-table.js');
  const table = render(summarise(readLines(fs.readFileSync(runsLog, 'utf8'))));
  const numbersHtml = `<!doctype html><meta charset=utf-8><body style="margin:0;background:#0d1117;color:#e6edf3;font:14px 'Segoe UI',sans-serif;width:1100px;height:620px"><div style="padding:24px 28px"><div style="font-size:22px;font-weight:600;margin-bottom:12px">5. Before / after, from runs.jsonl</div><pre style="font:13px Consolas,monospace;white-space:pre-wrap;background:#010409;border:1px solid #30363d;padding:12px">${esc(table.replace(/\|/g, ' | '))}</pre><div style="color:#8b949e">Generated by scripts/demo/rerun-policy-table.js. The gate is a ${GATE_MS / 1000} s stand-in for a real suite.</div></div></body>`;
  for (let i = 0; i < 4; i++) shoot(chrome, numbersHtml, path.join(frames, `${String(++k).padStart(5, '0')}.png`), tmp);
  shoot(chrome, numbersHtml, path.join(OUT, 'screenshots', 'scene-5-numbers.png'), tmp);

  for (const f of ['recording.mp4', 'recording.gif']) fs.rmSync(path.join(OUT, f), { force: true });
  const { recordFrames } = require('./recorder.js');
  recordFrames({ framesDir: frames, outDir: OUT, fps: 2, gifFallback: { delayCs: 50, maxWidth: 1100 } });
  spawnSync(process.execPath, [path.join(__dirname, 'rerun-policy-table.js'), path.join(OUT, 'runs.jsonl'), '--write', path.join(OUT, 'README.md')], { stdio: 'inherit' });
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`Rerun-policy demo written to ${path.relative(ROOT, OUT)}`);
}

main().catch((err) => {
  console.error('Rerun-policy demo failed:', err);
  process.exit(1);
});
