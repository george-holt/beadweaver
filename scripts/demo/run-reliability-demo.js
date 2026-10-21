#!/usr/bin/env node
'use strict';

/*
 * The dispatcher-reliability demo (bw-qygp.2): every failure case of epic bw-qygp driven in a real VS Code window, with
 * where each bead ends. Today's headless dispatch (a background `claude -p` per bead), with the scripted stand-in for
 * claude (scripts/demo/fake-claude.js) on PATH, so no quota is spent.
 *
 *   npm run demo:reliability      [--keep] [--out <dir>] [--phases 1|2|both] [--grep <regex>]
 *
 * A fresh isolated bw-demo copy, port, profile and extest storage per run (bw-evtx); the window is driven by
 * vscode-extension-tester (scripts/demo/reliability-demo.ts, two phases: the second is a fresh window after a quit). The only
 * things done to a bead are what a user does in the window (Sling now, Verify now); no bd or git repair. Writes
 * docs/demos/dispatcher-reliability/: screenshots/, recording.mp4 (window resolution, ffmpeg) and walkthrough.md, whose
 * per-case status comes from what the run recorded: a case it could not drive says so. Exits 1 if any phase or case failed.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { createDemoRun } = require('../demo-workspace.js');
const { BD } = require('../seed-bw-demo.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { encode } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT_DEFAULT = path.join(ROOT, 'docs', 'demos', 'dispatcher-reliability');

// key -> the bead name the suite uses (reliability-demo.ts BEADS)
const BEAD_NAMES = ['reload', 'crash', 'interrupted', 'retry', 'stuck', 'quit', 'gone'];

const CASES = [
  {
    key: 'A', short: "Ready to merge", video: 'A-window-reload', title: 'Window reload mid-session', bead: 'reload',
    does: 'A session is slung and running; the window is reloaded (Developer: Reload Window).',
    ends: 'The session process outlives the reload; its handoff is verified and the bead ends **Ready to merge** (Needs You, action: Merge).',
    shots: [['A1-reload-before', 'Before: the bead is in flight (Sessions / badge).'], ['A2-reload-after-session-survived', 'After the reload: the session process (same pid) is still alive, but the new window cannot see a headless session, so Needs You shows it as Session lost until the handoff is verified. Honest limitation of headless dispatch.'], ['A3-reload-ends-ready-to-merge', 'End: Needs You lists it under Ready to merge.']],
  },
  {
    key: 'B', short: "Ready to merge", video: 'B-host-crash', title: 'Extension host crash mid-session', bead: 'crash',
    does: 'The extension host process (the parent of the session) is killed with Stop-Process while the session runs; VS Code restarts the host.',
    ends: 'The session survives; the restarted extension finds the bead without a live session, and after the grace the reconciler verifies its fresh handoff: **Ready to merge**.',
    shots: [['B1-crash-before', 'Before: in flight.'], ['B2-crash-host-gone', 'After the host was killed and VS Code restarted it: the session is still in flight (In session), the bead untouched.'], ['B3-crash-ends-ready-to-merge', 'End: Ready to merge in Needs You.']],
  },
  {
    key: 'C', short: "Ready to merge", video: 'C-window-quit', title: 'Window quit with sessions running', bead: 'quit',
    does: 'Two sessions are slung (this one and case F\'s), then the window is quit (Workbench: Quit). A fresh window is opened on the same workspace.',
    ends: 'The quit does not kill the session; the fresh window verifies its handoff: **Ready to merge**.',
    shots: [['C1-quit-before', 'Before the quit: one session in flight.'], ['C2-quit-two-in-flight', 'Two sessions in flight when the window is quit.'], ['C3-quit-fresh-window', 'The fresh window right after it opens.'], ['C4-quit-ends-ready-to-merge', 'End: Ready to merge.']],
  },
  {
    key: 'D', short: "Ready to merge (verify resumed by the reconciler)", video: 'D-interrupted-verify', title: 'Verify interrupted by a host crash', bead: 'interrupted',
    does: 'The session hands off and verify starts (a deliberately slow check); the extension host is killed while verify runs.',
    ends: 'The bead is left **Verifying** with nobody to finish it; the restarted extension\'s reconciler resumes the verify (note `resume-verify`) and it ends **Ready to merge**.',
    shots: [['D1-verify-in-flight', 'Verify running.'], ['D2-host-gone-during-verify', 'The host is gone mid-verify.'], ['D3-interrupted-verify-ends-ready-to-merge', 'End: Ready to merge.']],
  },
  {
    key: 'E', short: "Ready to merge (after one retry)", video: 'E-failed-verify-retry', title: 'Failed verify, then retry', bead: 'retry',
    does: 'The verify command fails the first time (the work is missing a fix); the dispatcher sends the failure back to the same session (`claude --resume`), which revises and hands off again.',
    ends: 'Verify passes on the second attempt: **Ready to merge** (one retry spent, recorded on the bead).',
    shots: [['E1-retry-ends-ready-to-merge', 'End: Ready to merge in Needs You.'], ['E2-retry-detail', 'The bead\'s detail in the Dispatch panel.']],
  },
  {
    key: 'F', short: "Needs You: Ended without a handoff, with Verify now; after Verify now, Ready to merge", video: 'F-ended-no-handoff', title: 'Session ended without a handoff while no window was watching', bead: 'gone',
    does: 'Slung together with case C; this scripted session exits without writing a handoff, after the window was quit. Nothing saw it end.',
    ends: 'The fresh window\'s reconciler offers it under Needs You as **Ended without a handoff**, with **Verify now**. Verify now records the missing handoff, sends the failure back to the session (retry), which hands off; verify passes: **Ready to merge**.',
    shots: [['F1-ended-without-handoff-needs-you', 'The Needs You entry.'], ['F2-ended-without-handoff-detail-verify-now', 'The bead\'s detail with Verify now.'], ['F3-verify-now-ends-ready-to-merge', 'End: Ready to merge.']],
  },
  {
    key: 'G', short: "Needs You: Failed, with the reason and the session output; actions Open handoff, Input needed, Take over, Connect, Set aside", video: 'G-no-handoff-stuck', title: 'Session ends without a handoff, and again on the retry', bead: 'stuck',
    does: 'With the window open, the session exits without a handoff; verify records why; the one retry also ends without a handoff.',
    ends: 'Retries are spent, so the bead waits in Needs You as **Failed** with the reason and the session\'s output (bw-rdcs.18), and the actions to answer, connect, relaunch or set aside. Nothing is lost; it is a human\'s now.',
    shots: [['G1-no-handoff-failed-needs-you', 'Needs You: Failed.'], ['G2-no-handoff-detail-reason-and-log', 'The bead\'s detail: the reason and the actions.']],
  },
];

function bd(cwd, ...args) {
  const env = { ...process.env };
  delete env.BEADS_DIR; // the demo copy's own store, never one the shell happens to point at
  const r = spawnSync(BD, args, { cwd, encoding: 'utf8', env });
  if (r.status !== 0) throw new Error(`bd ${args.join(' ')} failed in ${cwd}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/** One bead per case, created in the demo copy (the basic seed has too few eligible ones): P1 with criteria and no backticked check, so the scripted session needs no `check`. */
function createBeads(demo) {
  const out = {};
  for (const name of BEAD_NAMES) {
    const id = `demo-rel-${name}`;
    bd(demo, 'create', '--id', id, '--title', `Write the ${name} note`, '--description', `A small note for the ${name} case of the reliability demo.`,
      '--acceptance', '1. A note file is committed on the bead branch\n2. The note says what it is for','-t', 'task', '-p', '1', '--silent');
    out[name] = id;
  }
  return out;
}

/** Launching refuses without /bw-dispatch in the workspace; the check script is the verify command. Committed, so every bead worktree cut from main carries them. */
function commitDemoFiles(demo) {
  fs.mkdirSync(path.join(demo, '.claude', 'commands'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(demo, '.claude', 'commands', 'bw-dispatch.md'));
  fs.mkdirSync(path.join(demo, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'reliability-check.js'), path.join(demo, 'scripts', 'reliability-check.js'));
  git(demo, 'add', '.claude/commands/bw-dispatch.md', 'scripts/reliability-check.js');
  git(demo, 'commit', '-q', '-m', '/bw-dispatch and the verify check for the reliability demo');
}

/** A directory holding claude.cmd, the scripted stand-in for the claude executable; first on PATH, the extension takes its real launch and resume paths. */
function fakeClaudeDir(logDir) {
  const dir = tempWorkspace('bw-fake-claude-');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\r\nnode "${path.join(ROOT, 'scripts', 'demo', 'fake-claude.js')}" %* >> "${logDir}\\claude-%RANDOM%%RANDOM%.log" 2>&1\r\n`);
  return dir;
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits until the previous window has let go of the storage settings directory (see run-window-scenarios.js settingsReleased). */
async function settingsReleased(storage) {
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

const readResults = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

/** PNG width and height from the IHDR chunk. */
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

/**
 * recording.mp4 from the captured frames, at the window's own resolution (1 frame per 0.5 s, the capture rate), each case's
 * frames captioned with its title. Returns { width, height, frames, seconds }.
 */
function makeVideo(framesDir, out) {
  const files = fs.readdirSync(framesDir).filter((f) => f.endsWith('.png')).sort();
  if (files.length === 0) return undefined;
  const { w, h } = pngSize(path.join(framesDir, files[0]));
  const ev = (n) => n + (n % 2);
  const W = ev(w);
  const H = ev(h);
  const list = files.map((f) => `file '${path.join(framesDir, f).replace(/\\/g, '/')}'\nduration 0.5`).join('\n') + `\nfile '${path.join(framesDir, files[files.length - 1]).replace(/\\/g, '/')}'\n`;
  const listFile = path.join(framesDir, 'list.txt');
  fs.writeFileSync(listFile, list);
  const font = "'C\\:/Windows/Fonts/arial.ttf'";
  const filters = [`scale=${W}:${H}:force_original_aspect_ratio=decrease`, `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2`];
  for (const c of CASES) {
    const idx = files.map((f, i) => (f.includes(`-${c.video}.png`) ? i : -1)).filter((i) => i >= 0);
    if (idx.length === 0) continue;
    const text = `Case ${c.key} - ${c.title}`.replace(/[^A-Za-z0-9 -]/g, '');
    filters.push(`drawtext=fontfile=${font}:text='${text}':x=24:y=h-56:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=10:enable='between(n,${idx[0]},${idx[idx.length - 1]})'`);
  }
  encode({ output: out, concat: { listFile, filters, rate: 2 } });
  return { width: W, height: H, frames: files.length, seconds: files.length * 0.5 };
}

function writeWalkthrough(out, ctx) {
  const { runId, exits, results, beads, video, date } = ctx;
  const by = (key) => results.filter((r) => r.case === key);
  const ended = (key) => by(key).find((r) => r.result);
  const lines = [];
  lines.push('# Demo: every failure case ends in a terminal state or an actionable Needs You entry', '');
  lines.push(`Generated by \`npm run demo:reliability\` on ${date} (run \`${runId}\`: a fresh isolated bw-demo copy, port, profile and extension host; the shared bead store is never touched). ` +
    `Recording: [recording.mp4](recording.mp4)${video ? ` (${video.width}x${video.height}, the window's own resolution, ${video.seconds.toFixed(0)} s, each case captioned)` : ''}.`, '');
  lines.push('> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/), the recommended player for demo recordings. A recording with captions carries them as a subtitle track in the file (what to validate at each step) and as a sidecar `recording.srt` next to it, which VLC loads on its own, so they show from the start: switch them off and on with **Subtitle > Sub Track** (*Disable*, then a track) or press **V** to cycle the subtitle tracks. See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).', '');
  lines.push('**What this covers.** Today\'s dispatch: each slung bead is a headless background `claude -p` session. The sessions here are a scripted stand-in for `claude` ' +
    '(`scripts/demo/fake-claude.js`), so no quota is spent: what is real is the extension, the window, the bead store, git, the dispatcher\'s verify, retry and reconciler. ' +
    'What is scripted is the session\'s behaviour (it commits one file and writes a handoff, or deliberately does not). Dispatch is planned to move to interactive terminals (epic bw-zfkb); ' +
    'the cases below are the headless dispatcher\'s and will need redoing against that.', '');
  lines.push('**No manual repair.** In every case below the only things done to a bead are what a user does in the window: **Sling now** and, in case F, **Verify now**. ' +
    'No `bd` or `git` command touches a bead between the failure and the end state; the script reads the bead store only to assert and to record evidence.', '');
  lines.push('## Result', '');
  lines.push('| case | what failed | where the bead ends | driven | evidence |', '|---|---|---|---|---|');
  for (const c of CASES) {
    const r = ended(c.key);
    const id = beads[c.bead];
    const evidence = r ? `bead \`${id}\`${r.session ? `, session \`${r.session}\`` : ''}${r.pid ? ` (pid ${r.pid})` : ''}, ends \`${r.endState}\`` : 'none';
    lines.push(`| ${c.key} | ${c.title} | ${c.ends.split(':')[0].split(';')[0].replace(/\*\*/g, '')} | ${r ? '**yes**' : '**NOT DRIVEN**'} | ${evidence} |`);
  }
  lines.push('| (routine shell commands) | headless permissions | n/a | **not covered** | see below |', '');
  for (const c of CASES) {
    const r = ended(c.key);
    lines.push(`## Case ${c.key}: ${c.title}`, '');
    if (!r) {
      lines.push('**NOT DRIVEN in this run.** The recorded evidence is empty for this case; the run failed or was restricted before reaching it.', '');
    }
    lines.push(`**What is done.** ${c.does}`, '', `**Where it ends.** ${c.ends}`, '');
    for (const [name, caption] of c.shots) {
      if (fs.existsSync(path.join(out, 'screenshots', `${name}.png`))) {
        lines.push(`![${caption}](screenshots/${name}.png)`, '', `*${caption}*`, '');
      } else {
        lines.push(`*(no screenshot \`${name}\`: ${caption})*`, '');
      }
    }
    if (r) {
      const extra = { ...r };
      delete extra.case;
      lines.push('Recorded evidence: `' + JSON.stringify({ bead: beads[c.bead], ...extra }) + '`', '');
    }
  }
  lines.push('## Not covered: routine shell commands', '');
  lines.push('The epic also names "routine shell commands" (a headless session asking permission for `git status`, `node --test` and the like). **Not driven here, on purpose.** ' +
    'The scripted session runs no tools and so never reaches the permission broker; a scripted "ask" would demonstrate the script, not the product, and the real thing needs a real `claude` session (quota). ' +
    'Headless routine-command permissions are also superseded by the move to interactive terminals (bw-zfkb; the decision is recorded in bw-dejk). ' +
    'What does exist for the headless path: the allowlist and its checks (bw-urfw, verified in a real extension by bw-pwkn) and the heredoc fix (bw-qygp.3).', '');
  lines.push('## Run', '');
  lines.push('| phase | extest exit |', '|---|---|');
  for (const e of exits) lines.push(`| ${e.phase} | ${e.exit} |`);
  lines.push('', 'Regenerate: `npm run demo:reliability`. About 15 to 25 minutes (the waits are real: the reconciler\'s poll is 60 s).', '');
  fs.writeFileSync(path.join(out, 'walkthrough.md'), lines.join('\n'));
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const argv = process.argv.slice(2);
  const take = (name) => {
    const i = argv.indexOf(name);
    return i < 0 ? undefined : argv.splice(i, 2)[1];
  };
  const outArg = take('--out');
  const outDir = outArg ? path.resolve(outArg) : OUT_DEFAULT;
  // The output directory is emptied first: never the repository or anything that contains it.
  if (!path.relative(outDir, ROOT).startsWith('..') || path.relative(outDir, process.cwd()) === '') throw new Error(`refusing to use ${outDir} as the output directory`);
  const phases = take('--phases') ?? 'both';
  const grepOverride = take('--grep');
  const keep = argv.includes('--keep');

  const run = await createDemoRun({ scenario: 'basic', keep, label: 'demo:reliability' });
  const runId = path.basename(path.dirname(run.demo)).replace(/^bw-demo-/, '');
  const exits = [];
  let results = [];
  let beads = {};
  const shim = [];
  try {
    ensureTemplate();
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(path.join(os.tmpdir(), 'bw-extest-template'), run.storage, { recursive: true });
    // bw-zdns: so the driven window lands on the project's default monitor (or BW_DEMO_SCREEN, when set),
    // matched by this run's own --storage below.
    Object.assign(process.env, { BW_DEMO_STORAGE: run.storage, ...resolveScreenEnv() });
    const scratch = path.dirname(run.storage);
    const logDir = path.join(scratch, 'session-logs');
    fs.mkdirSync(logDir, { recursive: true });
    const resultsFile = path.join(scratch, 'results.jsonl');
    const hostTmp = path.join(scratch, 'tmp');
    fs.mkdirSync(hostTmp);

    // an origin left by another session's setup would make the merge queue push; this demo is local
    try {
      git(run.demo, 'remote', 'remove', 'origin');
    } catch {
      /* none: the normal case */
    }
    commitDemoFiles(run.demo);
    beads = createBeads(run.demo);
    console.log(`reliability demo: run ${runId}, workspace ${run.demo}, beads ${JSON.stringify(beads)}`);

    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });
        const dir = fakeClaudeDir(logDir);
    shim.push(dir);
    // The scripted behaviour, per bead, in the environment the extension host (and so its sessions and verify) inherits.
    Object.assign(process.env, {
      PATH: dir + path.delimiter + process.env.PATH,
      BW_FAKE_LINGERS: [`${beads.reload}:30`, `${beads.crash}:40`, `${beads.interrupted}:3`, `${beads.retry}:3`, `${beads.stuck}:3`, `${beads.quit}:60`, `${beads.gone}:60`].join(','),
      BW_FAKE_RESUME_LINGER: '8',
      BW_FAKE_NOHANDOFF_LAUNCH: beads.gone,
      BW_FAKE_NOHANDOFF_ALWAYS: beads.stuck,
      BW_CHECK_FAIL_UNTIL_REVISED: beads.retry,
      BW_CHECK_SLOW: `${beads.interrupted}:45`,
    });

    const settings = path.join(scratch, 'settings.json');
    fs.writeFileSync(settings, JSON.stringify({
      'window.newWindowDimensions': 'maximized',
      'window.restoreWindows': 'none',
      'security.workspace.trust.enabled': false,
      'window.dialogStyle': 'custom',
      'beadweaver.lite.verifyCommands': ['node scripts/reliability-check.js'],
      'beadweaver.lite.maxSessions': 6,
      'beadweaver.lite.reconcileGraceSeconds': 20,
    }, null, 2));

    const plan = [
      { name: 'phase 1 (one window)', grep: grepOverride ?? '^R1', on: phases !== '2' },
      { name: 'phase 2 (fresh window after the quit)', grep: '^R2', on: phases !== '1' },
    ].filter((p) => p.on);
    for (const [i, phase] of plan.entries()) {
      if (i > 0) await settingsReleased(run.storage);
      Object.assign(process.env, {
        BW_WINDOW_DEMO: run.demo,
        BW_WINDOW_BEADS: JSON.stringify(beads),
        BW_WINDOW_LOGDIR: logDir,
        BW_WINDOW_RESULTS: resultsFile,
        BW_WINDOW_GREP: phase.grep,
        BW_REL_OUT: outDir,
        // The window's own temp directory: the dispatcher's verify checkouts and the check's markers go here, so a stale locked
        // bw-verify-* directory left in the shared one by another run cannot stall this run's verify (it did: bw-qygp.2's notes).
        TEMP: hostTmp,
        TMP: hostTmp,
      });
      let exit = 0;
      try {
        extest(['setup-and-run', 'out/demo/reliability-demo.js', '--storage', run.storage, '--extensions_dir', extensionsDirOf(run),
          '--mocha_config', 'scripts/demo/.mocharc.js', '--code_settings', settings, '--open_resource', run.demo]);
      } catch (err) {
        exit = Number(/exited (\d+)/.exec(err.message)?.[1] ?? 1);
      }
      exits.push({ phase: phase.name, exit });
      if (i === 0 && plan.length > 1) {
        const pid = readResults(resultsFile).find((r) => r.case === 'C' && r.pid)?.pid;
        const survived = pid !== undefined && alive(pid);
        fs.appendFileSync(resultsFile, JSON.stringify({ case: 'C', note: 'after quit', pid, survivedQuit: survived }) + '\n');
        console.log(`reliability demo: case C session pid ${pid} ${survived ? 'is still running' : 'is gone'} after the quit`);
      }
    }
    results = readResults(resultsFile);
    if (exits.some((e) => e.exit !== 0)) fs.writeFileSync(path.join(outDir, 'sessions.log'), fs.readdirSync(logDir).filter((n) => n.startsWith('claude-')).map((n) => fs.readFileSync(path.join(logDir, n), 'utf8')).join('\n')); // kept only for a failed run, to diagnose it
  } finally {
    run.cleanup();
    for (const d of shim) removeTempWorkspace(d);
  }

  const frames = path.join(outDir, 'frames');
  let video;
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    video = makeVideo(frames, path.join(outDir, 'recording.mp4'));
    console.log(`recording.mp4: ${(fs.statSync(path.join(outDir, 'recording.mp4')).size / 1e6).toFixed(1)} MB, ${video.width}x${video.height}, ${video.frames} frames`);
  }
  fs.rmSync(frames, { recursive: true, force: true });
  writeWalkthrough(outDir, { runId, exits, results, beads, video, date: new Date().toISOString().slice(0, 10) });
  const undriven = CASES.filter((c) => !results.some((r) => r.case === c.key && r.result));
  for (const e of exits) console.log(`RESULT ${e.phase}: ${e.exit === 0 ? 'pass' : 'FAIL'} (extest exit ${e.exit})`);
  for (const c of CASES) console.log(`RESULT case ${c.key} (${c.title}): ${undriven.includes(c) ? 'NOT DRIVEN' : 'driven'}`);
  console.log(`Reliability demo written to ${path.relative(ROOT, outDir)} (run ${runId})`);
  process.exit(exits.some((e) => e.exit !== 0) || (undriven.length > 0 && phases === 'both' && !grepOverride) ? 1 : 0);
}

main().catch((err) => {
  console.error('Reliability demo failed:', err);
  process.exit(1);
});
