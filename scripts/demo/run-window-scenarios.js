#!/usr/bin/env node
'use strict';

/*
 * Driven-window scenarios for the dispatcher (bw-rdef): the clean-install check's residual scenarios 2, 4, 6 and 7
 * (docs/design/clean-install.md section 4), which `claude -p` cannot reach because they need the extension activated in a
 * real extension host and window events. Each runs in its own throwaway bw-demo copy (bw-evtx) under a window driven by
 * vscode-extension-tester; the scripted session (scripts/demo/fake-session.js, bw-hahj) stands in for claude, so no quota
 * is spent. The assertions are in scripts/demo/window-scenarios.ts, one suite per scenario.
 *
 *   node scripts/demo/run-window-scenarios.js <2|4|6|7|all> [--keep]
 *
 *   2  reconciler: a session-lost bead with a fresh handoff is auto-verified, once       (bw-rzuv.1)
 *   4  a running session survives window reload and quit; verify then fires once         (bw-pnct)
 *   6  session end triggers verify through the real wiring: command end, terminal close  (bw-yvkd)
 *   7  Relaunch: the session gets the id written to dispatch_session                      (bw-qwbh, id half only)
 *
 * Prints one line per phase (scenario, session id, pass/fail) and exits 1 if any phase failed.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createDemoRun } = require('../demo-workspace.js');
const { BD } = require('../seed-bw-demo.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { takeSlot } = require('../take-slot.js');
const { buildWindowSettings } = require('./window-settings.js');

const ROOT = path.resolve(__dirname, '..', '..');
const FAKE = path.join(__dirname, 'fake-session.js');
const STAGED_SESSION = 'staged-session-0000';

const SCENARIOS = {
  '2': { beads: ['lost'], handoff: ['lost'], phases: [{ grep: '^S2 ', linger: 0, grace: 5 }] },
  // Phase 1 slings, reloads, quits; between the phases the runner checks the process outlived the quit; phase 2 is a fresh window.
  '4': { beads: ['sling'], phases: [{ grep: '^S4a ', linger: 150, grace: 10 }, { grep: '^S4b ', linger: 150, grace: 10 }] },
  // Grace is an hour so the reconciler cannot be what ended the session: only the terminal wiring can.
  '6': { beads: ['ended', 'closed'], phases: [{ grep: '^S6a ', linger: 8, grace: 3600 }, { grep: '^S6b ', linger: 90, grace: 3600 }] },
  '7': { beads: ['relaunch'], phases: [{ grep: '^S7 ', linger: 8, grace: 3600 }] },
};

function bd(cwd, ...args) {
  const env = { ...process.env };
  delete env.BEADS_DIR; // the demo copy's own store, never one the shell happens to point at
  const r = spawnSync(BD, args, { cwd, encoding: 'utf8', env });
  if (r.status !== 0) throw new Error(`bd ${args.join(' ')} failed in ${cwd}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}

/** `n` open beads `bd ready` lists with no dispatch label and no backticked check in the criteria (the scripted session gives no `check`). */
function pickBeads(demo, n) {
  const ready = JSON.parse(bd(demo, 'ready', '--json', '--exclude-type=epic,decision', '--limit', '0'));
  const ok = ready.filter((b) => !(b.labels ?? []).some((l) => l.startsWith('dispatch-')) && !/`/.test(b.acceptance_criteria ?? '') && (b.acceptance_criteria ?? '').trim() !== '');
  if (ok.length < n) throw new Error(`need ${n} usable beads in the demo workspace, found ${ok.length}`);
  return ok.slice(0, n).map((b) => b.id);
}

/** A bead the dispatcher slung ten minutes ago whose session is gone: running label, in_progress, a worktree; with `handoff`, a fresh done handoff. */
function stageLost(demo, id, handoff) {
  bd(demo, 'update', id, '--status', 'in_progress', '--add-label', 'dispatch-running',
    '--set-metadata', `dispatch_started_at=${new Date(Date.now() - 10 * 60_000).toISOString()}`,
    '--set-metadata', `dispatch_session=${STAGED_SESSION}`);
  const script = handoff
    ? `require(${JSON.stringify(FAKE)}).main([${JSON.stringify(id)}])`
    : `const f = require(${JSON.stringify(FAKE)}); f.ensureWorktree(f.repoRoot(process.cwd()), ${JSON.stringify(id)})`;
  const r = spawnSync(process.execPath, ['-e', script], { cwd: demo, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`staging ${id} failed: ${(r.stderr || r.stdout).trim()}`);
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits until the previous window has let go of the storage settings directory (extest cleans it and fails with EBUSY otherwise; the surviving session holds handles there until it ends). */
async function settingsReleased(storage) {
  // A quit leaves ChromeDriver and a VS Code helper running, holding the directory. Stop what runs from this run's storage;
  // the scripted session (node, started from the extension host with the log directory, not the storage) is left alone.
  if (process.platform === 'win32') {
    const q = storage.replace(/'/g, "''");
    spawnSync('powershell', ['-NoProfile', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${q}') -and $_.Name -ne 'node.exe' -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`]);
  }
  const dir = path.join(storage, 'settings');
  for (let waited = 0; waited < 300_000; waited += 3000) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

function readResults(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}

async function runScenario(key, keep) {
  const sc = SCENARIOS[key];
  const run = await createDemoRun({ scenario: 'basic', keep, label: `window-scenario-${key}` });
  const out = [];
  try {
    ensureTemplate();
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(path.join(require('node:os').tmpdir(), 'bw-extest-template'), run.storage, { recursive: true });
    const scratch = path.dirname(run.storage);
    const logDir = path.join(scratch, 'session-logs');
    fs.mkdirSync(logDir, { recursive: true });
    const resultsFile = path.join(scratch, 'results.jsonl');
    const ids = pickBeads(run.demo, sc.beads.length);
    const beads = Object.fromEntries(sc.beads.map((name, i) => [name, ids[i]]));
    for (const name of sc.beads) {
      if (['lost', 'ended', 'closed', 'relaunch'].includes(name)) stageLost(run.demo, beads[name], (sc.handoff ?? []).includes(name));
    }
    console.log(`window scenario ${key}: workspace ${run.demo}, beads ${JSON.stringify(beads)}`);
    for (const [i, phase] of sc.phases.entries()) {
      if (i > 0) await settingsReleased(run.storage); // the surviving scripted session holds inherited handles under it until it ends
      const settings = path.join(scratch, `settings-${i}.json`);
      fs.writeFileSync(settings, JSON.stringify(buildWindowSettings(ROOT, logDir, { linger: phase.linger, graceSeconds: phase.grace }), null, 2));
      Object.assign(process.env, {
        BW_WINDOW_DEMO: run.demo,
        BW_WINDOW_BEADS: JSON.stringify(beads),
        BW_WINDOW_LOGDIR: logDir,
        BW_WINDOW_RESULTS: resultsFile,
        BW_WINDOW_STAGED_SESSION: STAGED_SESSION,
        BW_WINDOW_GREP: phase.grep,
      });
      let exit = 0;
      try {
        extest(['setup-and-run', 'out/demo/window-scenarios.js', '--storage', run.storage, '--extensions_dir', extensionsDirOf(run),
          '--mocha_config', 'scripts/demo/.mocharc.js', '--code_settings', settings, '--open_resource', run.demo]);
      } catch (err) {
        exit = Number(/exited (\d+)/.exec(err.message)?.[1] ?? 1);
      }
      out.push({ scenario: key, phase: phase.grep.replace(/[\^ ]/g, ''), exit });
      // Scenario 4: the quit ended phase 1's window; the scripted session's process must still be there.
      if (key === '4' && i === 0) {
        const pid = readResults(resultsFile).find((r) => r.pid)?.pid;
        const survived = pid !== undefined && alive(pid);
        fs.appendFileSync(resultsFile, JSON.stringify({ note: 'after quit', pid, survivedQuit: survived }) + '\n');
        console.log(`window scenario 4: session pid ${pid} ${survived ? 'is still running' : 'is GONE'} after the window quit`);
      }
    }
    return { out, results: readResults(resultsFile), beads };
  } finally {
    run.cleanup();
  }
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const argv = process.argv.slice(2);
  const keep = argv.includes('--keep');
  const which = argv.filter((a) => !a.startsWith('--'))[0];
  const keys = which === 'all' ? Object.keys(SCENARIOS) : [which];
  if (!which || keys.some((k) => !SCENARIOS[k])) throw new Error('usage: run-window-scenarios.js <2|4|6|7|all> [--keep]');
  await takeSlot({ cwd: ROOT }); // bw-unfy.10: before any workspace or VS Code launch; released at exit
  let failed = false;
  for (const key of keys) {
    const { out, results, beads } = await runScenario(key, keep);
    for (const p of out) {
      failed ||= p.exit !== 0;
      console.log(`RESULT scenario ${p.scenario} phase ${p.phase}: ${p.exit === 0 ? 'pass' : 'FAIL'} (extest exit ${p.exit})`);
    }
    for (const r of results) console.log(`  evidence: ${JSON.stringify({ beads, ...r })}`);
  }
  process.exit(failed ? 1 : 0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
