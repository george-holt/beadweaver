#!/usr/bin/env node
'use strict';

/*
 * The store epic's closing demo (bw-ejdw, epic bw-kxaq): an aged store behaves like a new one.
 *
 *   npm run demo:store     (compiles first; --out <dir> sets the output, --keep keeps the throwaway workspace)
 *
 * Writes docs/demos/bw-ejdw/: walkthrough.md (before and after figures, each beside the command that produced it, and
 * the conversion's own report), figures.json, and screenshots/01-old-bead-timeline.png.
 *
 * Isolation (docs/testing.md): the live store of this repo's main checkout is only READ (dolt log, dolt fsck, a size
 * walk, bd export --all, the autopush hook's state file). Everything that is written lives in a scratch directory:
 *   - "after" is a scratch project built from the live export (bd init + bd import) and converted by
 *     `node scripts/store/convert.js --rehearse`; its figures are measured on the converted store, and its backup push
 *     goes to a scratch bare Dolt remote (a file:// path), never GitHub;
 *   - the bead whose timeline is shown is made in a fresh demo workspace, converted the same way, then opened in a real
 *     VS Code (src/test/demo/store.demo.ts).
 * The live conversion and the overwrite of refs/dolt/data are the user's (bw-akng AC6); this demo does neither.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo');
const store = require('../metrics/store.js');
const { realDeps } = require('../store/convert.js');
const lib = require('./store-demo-lib.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD_ID = 'demo-aged';
const CONVERT_JS = path.join(ROOT, 'scripts', 'store', 'convert.js');
const deps = realDeps();

function mainRepoRoot() {
  const r = spawnSync('git', ['-C', ROOT, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git rev-parse --git-common-dir failed: ${(r.stderr || '').trim()}`);
  return path.dirname(r.stdout.trim());
}

/** The Dolt database directory inside a (converted) embedded bd project, from its metadata.json. */
function embeddedDb(project) {
  const beads = path.join(project, '.beads');
  const meta = JSON.parse(fs.readFileSync(path.join(beads, 'metadata.json'), 'utf8'));
  return path.join(beads, 'embeddeddolt', meta.dolt_database);
}

/** `node convert.js --rehearse <project>`: its stdout, or a throw carrying the output when it exits non-zero. */
function rehearse(project) {
  const r = spawnSync(process.execPath, [CONVERT_JS, '--rehearse', project], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`convert.js --rehearse exited ${r.status}:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

/** What the autopush hook last recorded for the live store: the "before" backup push, read from its state file. */
function livePushState(repo) {
  try {
    const { stateDir } = require('../../kit/hooks/lib/kit-location');
    const dir = stateDir(path.join(repo, '.claude', 'kit', 'hooks', 'state'));
    // The hook keys each file on a hash of the workspace path it saw, and several workspaces have written here (bead
    // worktrees, demo runs), so the key cannot be recomputed reliably: take the newest file that records a push.
    const files = fs
      .readdirSync(dir)
      .filter((f) => /^dolt-push-[0-9a-f]+\.json$/.test(f))
      .map((f) => ({ file: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (files.length === 0) return { state: null, file: path.join(dir, 'dolt-push-<key>.json') };
    return { state: JSON.parse(fs.readFileSync(files[0].file, 'utf8')), file: files[0].file };
  } catch (err) {
    return { state: null, file: `(unreadable: ${err.message})` };
  }
}

/** bd writes per landed bead through the metric's own counting: the recorded baseline vs. today's code. */
async function writesPerLandedBead() {
  const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'metrics', 'fixtures', 'bd-writes-lifecycle-baseline.json'), 'utf8'));
  const { analyse } = require('../metrics/bdWrites.js');
  const { lifecycleBdCalls } = require(path.join(ROOT, 'out', 'test', 'fakes', 'lifecycleScenario.js'));
  const now = await lifecycleBdCalls();
  if (!now.landed) throw new Error(`the lifecycle scenario did not land the bead: ${now.outcomes}`);
  const samplesOf = (calls) => Object.entries(calls).map(([action, verbs], i) => ({ at: `2026-11-18T00:00:0${i}.000Z`, action, beadId: 'bw-s', phases: verbs.map((v) => ({ name: `bd ${v}` })) }));
  const landed = { id: 'bw-s', status: 'closed', closed_at: '2026-11-18T01:00:00.000Z', metadata: { merged_commit: 'abc' } };
  const before = analyse(samplesOf(baseline.calls), [landed]).median;
  const after = analyse(samplesOf({ launch: now.launch, handoff: now.handoff, verify: now.verify, merge: now.merge }), [landed]).median;
  return { before, after, baselineCommit: baseline.commit };
}

/** Builds the scratch "after" project from the live export, converts it, and measures it. */
function measureAfter(repo, scratch) {
  const project = path.join(scratch, 'after-project');
  fs.mkdirSync(project, { recursive: true });
  // Its own git root, so bd does not walk up to a ~/.beads and treat that as this project's store.
  deps.git(['init', '-q'], project);
  const exportFile = path.join(scratch, 'live-export.jsonl');
  console.log('Exporting the live store (read only)...');
  deps.bd(['export', '--all', '-o', exportFile], repo);
  const first = fs.readFileSync(exportFile, 'utf8').split(/\r?\n/).find((l) => l.trim().startsWith('{') && !/"_type"\s*:\s*"memory"/.test(l));
  const prefix = first ? String(JSON.parse(first).id).split('-')[0] : 'bw';
  console.log(`Building a scratch project from the export (prefix ${prefix})...`);
  deps.bd(['init', '--prefix', prefix, '--non-interactive', '--quiet'], project);
  deps.bd(['import', exportFile], project);
  console.log('Converting the scratch project (convert.js --rehearse)...');
  const report = rehearse(project);
  const dir = embeddedDb(project);
  const collected = store.collect(dir);

  // The backup push: bd's pre-push integrity check is a dolt fsck; then the push itself, to a scratch bare remote.
  const remote = path.join(scratch, 'remote');
  fs.mkdirSync(remote, { recursive: true });
  store.runDolt(dir, ['remote', 'add', 'scratch', `file://${remote.replace(/\\/g, '/')}`], 60);
  const branch = (store.runDolt(dir, ['branch', '--show-current'], 60).stdout || 'main').trim() || 'main';
  const fsck = store.runDolt(dir, ['fsck'], 120);
  const push = store.runDolt(dir, ['push', 'scratch', branch], 600);
  return {
    report,
    collected,
    dir,
    push: { ok: push.ok && fsck.ok, seconds: fsck.seconds + push.seconds, detail: push.ok ? `integrity check ${lib.fmt(fsck.seconds)} s, then push ${lib.fmt(push.seconds)} s to a scratch remote` : push.error },
    branch,
  };
}

/** Makes a bead in the demo workspace with a weeks-old history, rating and measurements, then converts the workspace. */
function seedAndConvertDemo(demo) {
  const bd = (args) => spawnSync(BD, args, { cwd: demo, encoding: 'utf8' }); // BD is spawnable directly (seed-bw-demo.js)
  const ok = (r, what) => {
    if (r.status !== 0) throw new Error(`${what} failed: ${r.stderr || r.stdout}`);
  };
  ok(
    bd(['create', '--id', BEAD_ID, '--title', 'Greet the user by name', '--description', 'A bead worked weeks ago, before the store conversion.', '--acceptance', '1. The greeting names the user', '-t', 'task', '-p', '1', '--silent']),
    'bd create',
  );
  const day = 24 * 3600 * 1000;
  const t0 = Date.now() - 21 * day;
  const at = (min) => new Date(t0 + min * 60_000).toISOString();
  const events = [
    { kind: 'sling' },
    { kind: 'state', to: 'queued', source: 'observed', cause: 'sling' },
    { kind: 'step', step: 'Creating worktree', edge: 'started', min: 1 },
    { kind: 'step', step: 'Creating worktree', edge: 'ended', outcome: 'passed', min: 2 },
    { kind: 'session', edge: 'started', source: 'dispatcher', min: 3 },
    { kind: 'phase', phase: 'scope', min: 4 },
    { kind: 'phase', phase: 'read-source', min: 7 },
    { kind: 'phase', phase: 'seams', min: 12 },
    { kind: 'phase', phase: 'red', ac: 1, behavior: 1, name: 'the greeting names the user', min: 18 },
    { kind: 'phase', phase: 'green', ac: 1, behavior: 1, name: 'the greeting names the user', min: 31 },
    { kind: 'phase', phase: 'handoff', min: 40 },
    { kind: 'session', edge: 'ended', source: 'dispatcher', min: 44 },
    { kind: 'step', step: 'rerun', edge: 'started', min: 45 },
    { kind: 'step', step: 'rerun', edge: 'ended', outcome: 'passed', min: 49 },
    { kind: 'state', to: 'needs-merge', source: 'observed', cause: 'verify-attempt-1', min: 50 },
    { kind: 'step', step: 'squash', edge: 'started', min: 61 },
    { kind: 'step', step: 'squash', edge: 'ended', outcome: 'passed', min: 62 },
  ];
  events.forEach((e, i) => {
    const { min, ...rest } = e;
    ok(bd(['comments', 'add', BEAD_ID, `bw-event ${JSON.stringify({ v: 1, at: at(min ?? i), ...rest })}`]), 'bd comments add');
  });
  // The values the placement table moves to the journal (src/backend/dataPlacement.ts): a rating, a note, two measurements.
  ok(bd(['update', BEAD_ID, '--set-metadata', 'dx_rating=4', '--set-metadata', 'dx_note=Quick and clear', '--set-metadata', `first_commit_at=${at(25)}`, '--set-metadata', 'branch_commit_count=3']), 'bd update');
  console.log('Converting the demo workspace (convert.js --rehearse)...');
  rehearse(demo);
  // The moved values now live in the journal, not on the bead.
  const { measurementsOf } = require('../../kit/hooks/lib/journal-reader');
  const journal = measurementsOf(path.join(demo, '.beads'), BEAD_ID);
  const shown = spawnSync(BD, ['show', BEAD_ID, '--json'], { cwd: demo, encoding: 'utf8' });
  const row = JSON.parse(shown.stdout);
  const meta = (Array.isArray(row) ? row[0] : row).metadata || {};
  const stillOnBead = ['dx_rating', 'dx_note', 'first_commit_at', 'branch_commit_count'].filter((k) => k in meta);
  return { eventCount: events.length, journal, stillOnBead };
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-ejdw');
  const repo = mainRepoRoot();
  const liveDir = store.storeDir(repo);
  if (!liveDir) throw new Error(`no Dolt store under ${path.join(repo, '.beads', 'dolt')}: nothing to measure as "before"`);

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  const scratch = tempWorkspace('bw-store-demo-');

  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:store' });
  let failed = null;
  try {
    console.log(`Measuring the live store (read only): ${liveDir}`);
    const live = store.collect(liveDir, { seconds: 900 });
    const pushed = livePushState(repo);
    const writes = await writesPerLandedBead();
    const after = measureAfter(repo, scratch);

    const gaps = [...Object.values(live.gaps), ...Object.values(after.collected.gaps)];
    const figures = {
      before: {
        commits: live.commits,
        storeSizeMb: live.sizeMb,
        fsckSeconds: live.fsckSeconds,
        push: lib.pushStateOf(pushed.state),
        writes: writes.before,
        commands: {
          commits: `cd ${liveDir} && dolt log --oneline  (scripts/metrics/store.js collect)`,
          size: `node scripts/metrics/report.js --store ${repo}  (bytes under ${liveDir})`,
          fsck: `cd ${liveDir} && dolt fsck  (wall clock)`,
          push: `read ${pushed.file}  (written by kit/hooks/bd-dolt-autopush.js after each automatic bd dolt push)`,
          writes: `lifecycleBdCalls() recorded on ${writes.baselineCommit} (scripts/metrics/fixtures/bd-writes-lifecycle-baseline.json), counted by scripts/metrics/bdWrites.js`,
        },
      },
      after: {
        commits: after.collected.commits,
        storeSizeMb: after.collected.sizeMb,
        fsckSeconds: after.collected.fsckSeconds,
        push: after.push,
        writes: writes.after,
        commands: {
          commits: `cd <scratch>/after-project/.beads/embeddeddolt/<db> && dolt log --oneline`,
          size: `a byte walk of <scratch>/after-project/.beads/embeddeddolt/<db> after node scripts/store/convert.js --rehearse (scripts/metrics/disk.js walkBytes)`,
          fsck: `cd <scratch>/after-project/.beads/embeddeddolt/<db> && dolt fsck  (wall clock)`,
          push: `dolt fsck, then dolt push scratch ${after.branch}, in the converted store (a scratch file:// remote, never GitHub)`,
          writes: `lifecycleBdCalls() on this branch (src/test/fakes/lifecycleScenario.ts), counted by scripts/metrics/bdWrites.js`,
        },
      },
    };
    fs.writeFileSync(path.join(out, 'figures.json'), JSON.stringify(figures, null, 2));

    const seeded = seedAndConvertDemo(run.demo);

    const profile = run.profile;
    fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
    fs.writeFileSync(path.join(profile, 'User', 'settings.json'), JSON.stringify({ 'workbench.colorTheme': 'Default Dark Modern', 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'window.zoomLevel': 0 }, null, 2));
    const home = path.join(scratch, '.beadweaver');
    fs.mkdirSync(home, { recursive: true });
    const resultFile = path.join(scratch, 'timeline-result.json');

    const { runTests } = require('@vscode/test-electron');
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [run.demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'store.demo.js',
        BW_DEMO_PATH: run.demo,
        BW_DEMO_BEAD: BEAD_ID,
        BW_DEMO_OUT: out,
        BW_DEMO_RESULT: resultFile,
        BW_DEMO_DEBUG_PORT: String(run.port),
        BEADWEAVER_HOME: home,
        ...resolveScreenEnv(),
      },
    });
    const shot = JSON.parse(fs.readFileSync(resultFile, 'utf8'));

    const notes = [
      `Conversion duration, bead count and difference count are in the report in section 2. "After" commits, size and integrity-check seconds are measured on the converted scratch copy, not on the live store: the live conversion is the user's step (bw-akng AC6).`,
      `The scratch copy is built by \`bd init\` + \`bd import\` of the live export, so it starts without the live store's audit table history; the conversion archives whatever audit rows it does carry (see the report).`,
      ...(gaps.length ? gaps.map((g) => `Gap: ${g}`) : []),
      ...(live.commits === null ? ['For the commit count, bw-vctn measured 69,280 commits on a copy of this store with `dolt log` (recorded in its bead notes, 2026-11-17); this run could not repeat it.'] : []),
    ];
    fs.writeFileSync(
      path.join(out, 'walkthrough.md'),
      lib.walkthrough({
        date: new Date().toISOString().slice(0, 10),
        liveDir,
        figures,
        conversionReport: after.report,
        notes,
        timeline: { bead: BEAD_ID, rows: shot.rows, eventCount: seeded.eventCount, moved: `journal holds ${Object.entries(seeded.journal).map(([k, v]) => `${k}=${v}`).join(', ') || 'nothing'}; still stored on the bead: ${seeded.stillOnBead.join(', ') || 'none'}` },
      }),
    );
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
    removeTempWorkspace(scratch);
  }
  if (failed) throw failed;
  console.log(`Store demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Store demo failed:', err);
    process.exit(1);
  });
}

module.exports = { embeddedDb, writesPerLandedBead };
