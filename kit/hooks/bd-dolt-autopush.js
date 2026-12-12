#!/usr/bin/env node
'use strict';

/*
 * Global Stop hook: keep the Dolt bead store's off-machine backup current
 * without anyone remembering to run `bd dolt push`.
 *
 * Why this exists (machineTranslate-qrp6.5): configuring a Dolt remote
 * (qrp6.1) made a backup possible, not current. bd documents an auto-push
 * with a 5-minute debounce after Dolt commits (its CHANGELOG), but it does
 * not fire in this workspace: Dolt commits are happening
 * (.beads/export-state.json's last_dolt_commit advances, dolt.auto-commit=on)
 * and refs/dolt/data still sat unchanged across ~30 minutes and 9 new issues.
 * `bd dolt show` reports "Remotes: (none)" while `bd dolt remote list` reports
 * origin, so bd's auto-push path is most likely consulting a remote source
 * that the remote was never written to. Rather than depend on that, this
 * hook pushes on a schedule we control.
 *
 * Shape, chosen deliberately:
 *   - A push measured 33s against this remote, far too slow to run
 *     synchronously at the end of every turn, so the push is DETACHED and
 *     this hook returns immediately. It never blocks a stop and never
 *     reports a verdict -- unlike bd-stop-guard.js, nothing here is enforced.
 *   - Detaching makes failure silent, which is the failure mode this whole
 *     epic exists to remove. So every attempt's outcome is recorded in a
 *     state file, and bd-session-recover.js surfaces a failed or long-stale
 *     push at the next session start.
 *   - Debounced, so an active session pushes at most once per DEBOUNCE_MS
 *     rather than once per turn. A Stop inside the window schedules one
 *     trailing push at its end (bw-tcdq), so the restore point trails the
 *     last session's last stop by at most DEBOUNCE_MS plus the push itself.
 *     BD_DOLT_AUTOPUSH_DEBOUNCE_MS overrides the window (tests).
 *
 * State lives under .claude/kit/hooks/state/, not in the repo: these hooks are
 * not version controlled, and the epic that produced this one is partly about
 * bd writing into the working tree unasked. Keyed by the workspace path that
 * `bd where` resolves to, which is stable across git worktrees (verified:
 * the main checkout and a bead worktree both resolve to the same .beads).
 */

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { checkWorkspace, readStdinJson, runBd } = require('./lib/bd-common');
const { keepServerLog } = require('./lib/store-health');
const { stateDir } = require('./lib/kit-location');

const DEBOUNCE_MS = 15 * 60 * 1000;
const PUSH_TIMEOUT_MS = 10 * 60 * 1000;
/*
 * bd's pre-push integrity check (dolt fsck) has its own timeout, BEADS_FSCK_TIMEOUT, a Go duration, separate from the
 * transfer timeout (BEADS_CLI_TRANSFER_TIMEOUT, 5m). It gave up on a 1.9 GB store on 2026-11-04 (bw-usxe). Raised
 * to 8 minutes: well above bd's default, and under PUSH_TIMEOUT_MS so the check can fail with bd's own message
 * instead of this hook killing the whole push first. A value the user already set is kept.
 */
const FSCK_TIMEOUT = '8m';
const STATE_DIR = stateDir(path.join(__dirname, 'state'));

/* True when bd's output says the pre-push integrity check timed out (the case docs/runbooks/bead-store-recovery.md covers). */
function isFsckTimeout(detail) {
  return /integrity check.*timed out|fsck.*timed out/i.test(detail);
}

/* The .beads directory bd resolves for cwd, or null if it can't be read. */
function resolveWorkspace(cwd) {
  try {
    const { out } = runBd(['where', '-C', cwd]);
    const first = (out || '').split(/\r?\n/)[0].trim();
    return first || null;
  } catch {
    return null;
  }
}

function stateFileFor(workspace) {
  const key = crypto.createHash('sha1').update(workspace.toLowerCase()).digest('hex').slice(0, 16);
  return path.join(STATE_DIR, `dolt-push-${key}.json`);
}

/* Where the workspace's Dolt server log generations are kept (lib/store-health.js keepServerLog). */
function logArchiveFor(workspace) {
  const key = crypto.createHash('sha1').update(workspace.toLowerCase()).digest('hex').slice(0, 16);
  return path.join(STATE_DIR, `dolt-logs-${key}`);
}

function readState(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file); // never leave a half-written state file
}

/*
 * The detached half: run the push, record what happened. Invoked as
 * `node bd-dolt-autopush.js --worker <stateFile> <repoDir>`.
 */
function worker(stateFile, repoDir, delayMs = 0) {
  if (delayMs > 0) {
    // The trailing push (bw-tcdq): wait out the debounce, then record the attempt and push.
    setTimeout(() => {
      // The workspace or its state went away while waiting (a deleted sandbox): nothing to push.
      if (!fs.existsSync(stateFile) || !fs.existsSync(repoDir)) return;
      writeState(stateFile, {
        ...readState(stateFile),
        last_attempt_at: new Date().toISOString(),
        last_result: 'running',
        trailing_push_at: null,
      });
      worker(stateFile, repoDir);
    }, delayMs);
    return;
  }
  const finish = (patch) => {
    const state = readState(stateFile);
    writeState(stateFile, { ...state, ...patch, finished_at: new Date().toISOString() });
  };

  // BD_EXE_OVERRIDE lets the test suite substitute a fake bd; shell:true on
  // both paths so a .cmd shim works the same as the real exe on Windows.
  const bd = process.env.BD_EXE_OVERRIDE ? `"${process.env.BD_EXE_OVERRIDE}"` : 'bd';
  const env = { ...process.env, BEADS_FSCK_TIMEOUT: process.env.BEADS_FSCK_TIMEOUT || FSCK_TIMEOUT };
  const opts = { cwd: repoDir, timeout: PUSH_TIMEOUT_MS, encoding: 'utf8', shell: true, windowsHide: true, env };

  execFile(bd, ['dolt', 'push'], opts, (err, stdout, stderr) => {
    if (err) {
      const detail = `${stderr || ''}${stdout || ''}`.trim() || err.message;
      finish({ last_result: 'error', last_error: detail.slice(0, 600), last_failure: isFsckTimeout(detail) ? 'fsck-timeout' : null });
    } else {
      finish({ last_result: 'ok', last_error: null, last_failure: null, last_success_at: new Date().toISOString() });
    }
  });
}

function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--worker') {
    worker(argv[1], argv[2], Number(argv[3]) || 0);
    return;
  }

  const input = readStdinJson();
  const cwd = input.cwd || process.cwd();

  // Advisory only: every ambiguous case means "don't push", never "block".
  if (checkWorkspace(cwd) !== 'workspace') process.exit(0);

  const workspace = resolveWorkspace(cwd);
  if (!workspace) process.exit(0);

  const repoDir = path.dirname(workspace); // .../<repo>/.beads -> .../<repo>
  const stateFile = stateFileFor(workspace);
  const state = readState(stateFile);

  // bw-tcdq: archive the Dolt server log on every Stop, so a restart that truncates it cannot
  // erase the history that would explain an incident (2026-10-19 had none to read).
  keepServerLog(path.join(workspace, 'dolt-server.log'), logArchiveFor(workspace));

  const debounceMs = Number(process.env.BD_DOLT_AUTOPUSH_DEBOUNCE_MS) || DEBOUNCE_MS;
  const last = Date.parse(state.last_attempt_at || '') || 0;
  const wait = last + debounceMs - Date.now();
  let delayMs = 0;
  if (wait > 0) {
    // bw-tcdq: a Stop inside the window used to be dropped, so a session's last writes waited for
    // the next session anywhere in this workspace -- 6.5 hours on 2026-10-19, and the restore
    // point was missing exactly those. Schedule one trailing push at the window's end instead.
    const scheduled = Date.parse(state.trailing_push_at || '') || 0;
    if (scheduled && Date.now() < scheduled + PUSH_TIMEOUT_MS) process.exit(0); // already scheduled (or running)
    delayMs = wait;
    writeState(stateFile, { ...state, trailing_push_at: new Date(Date.now() + wait).toISOString() });
  } else {
    // Record the attempt BEFORE spawning, so a push that hangs or crashes still
    // holds the debounce and cannot be retried every turn.
    writeState(stateFile, {
      ...state,
      last_attempt_at: new Date().toISOString(),
      last_result: 'running',
      trailing_push_at: null,
    });
  }

  try {
    const child = spawn(process.execPath, [__filename, '--worker', stateFile, repoDir, String(delayMs)], {
      detached: true,
      stdio: 'ignore',
      // Without this, Windows gives a detached node.exe child its own new
      // console, which flashes visibly on screen every time this hook fires
      // (every Stop) even though stdio:'ignore' already hides its output.
      windowsHide: true,
    });
    child.unref();
  } catch {
    writeState(stateFile, {
      ...readState(stateFile),
      last_result: 'error',
      last_error: 'failed to spawn background push worker',
    });
  }

  // Deliberately NOT process.exit(0): that races the spawn and can kill the
  // worker before it exists. With the child unref'd, nothing holds the loop
  // open, so exiting naturally is both immediate and safe.
}

main();
