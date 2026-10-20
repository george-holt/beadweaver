/**
 * bw-eptd.1: empirical answers for docs/spikes/live-tui-sessions.md (a)-(c) and (e), plus the
 * resume half of (d). Driven by scripts/spike/live-tui/run.js against a real VS Code launched by
 * @vscode/test-electron, in a scratch workspace (never bw-demo, this repo's bead store, or
 * ~/.claude -- this spike only ever READS ~/.claude/sessions and ~/.claude/projects, and writes
 * nothing there except what a real `claude` invocation writes as its own normal operation).
 *
 * Every real `claude` child is launched with `--setting-sources "project,local"` (bw-rdcs's E10)
 * so this account's own global ~/.claude/settings.json allow-rules cannot mask the default ask
 * behaviour this spike is measuring, and `--permission-mode manual` so the interactive prompt
 * always asks rather than auto-accepting.
 */
import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { transcriptPath } from '../../views/sessionOutput';

const DIR = process.env.BW_SPIKE_DIR ?? '';
const RESULTS_FILE = path.join(DIR, 'live-tui-results.json');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// Compiled to out/test/spike/liveTui.spike.js, so three levels up is the worktree root -- same
// convention scripts/spike/live-tui/run.js uses from its own location.
const ROOT = path.resolve(__dirname, '..', '..', '..');
const SCRATCH_ROOT = path.join(ROOT, 'out', 'spike-live-tui-scratch');

// Under this worktree's own gitignored out/, not the OS temp dir: a `claude` launched with a
// temp-dir cwd has no trusted ancestor in ~/.claude.json and stalls at its folder-trust dialog; a
// cwd inside this already-trusted worktree launches normally.
function mkScratchDir(prefix: string): string {
  fs.mkdirSync(SCRATCH_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(SCRATCH_ROOT, prefix));
}

function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

interface ClaudeSessionFile {
  pid: number;
  sessionId: string;
  cwd: string;
  status?: string;
  [key: string]: unknown;
}

function readJSON<T>(p: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/** The one `~/.claude/sessions/<pid>.json` whose `cwd` matches, if any. Never throws. */
function findClaudeSession(cwd: string): ClaudeSessionFile | undefined {
  const dir = path.join(claudeConfigDir(), 'sessions');
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return undefined;
  }
  const target = normalizePath(cwd);
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const data = readJSON<ClaudeSessionFile>(path.join(dir, name));
    if (data && typeof data.cwd === 'string' && normalizePath(data.cwd) === target) {
      return data;
    }
  }
  return undefined;
}

/** claude restarts itself once on Windows at launch: an initial pid writes its own session file
 *  then exits, and a second pid (also a direct child of the shell) takes over as the real,
 *  long-running session. A cwd match on the now-dead first pid must not be returned. */
function pidAlive(pid: number): boolean {
  const r = cp.spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH']);
  return r.stdout.toString().includes(String(pid));
}

async function waitForClaudeSession(cwd: string, timeoutMs: number): Promise<ClaudeSessionFile> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = findClaudeSession(cwd);
    if (s && pidAlive(s.pid)) return s;
    await sleep(500);
  }
  const sessDir = path.join(claudeConfigDir(), 'sessions');
  let dump = '';
  try {
    dump = fs
      .readdirSync(sessDir)
      .map((n) => `${n}: ${fs.readFileSync(path.join(sessDir, n), 'utf8')}`)
      .join(' || ');
  } catch (e) {
    dump = `<could not list ${sessDir}: ${String(e)}>`;
  }
  const claudeProcs = cp.spawnSync('tasklist', ['/FI', 'IMAGENAME eq claude.exe', '/NH']).stdout.toString();
  throw new Error(`no LIVE ~/.claude/sessions/*.json matched cwd ${cwd} within ${timeoutMs}ms. dir=[${dump}] claude.exe processes=[${claudeProcs}]`);
}

interface TimelineEntry {
  tMs: number;
  status: string | undefined;
}

/** Samples the session's status every 300ms for `durationMs`, recording only changes. */
async function observeStatus(cwd: string, durationMs: number): Promise<TimelineEntry[]> {
  const start = Date.now();
  const timeline: TimelineEntry[] = [];
  let last: string | undefined | 'unset' = 'unset';
  while (Date.now() - start < durationMs) {
    const s = findClaudeSession(cwd);
    const st = s?.status;
    if (st !== last) {
      timeline.push({ tMs: Date.now() - start, status: st });
      last = st;
    }
    await sleep(300);
  }
  return timeline;
}

function runPowerShell(script: string): string {
  const r = cp.spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  return r.stdout?.trim() ?? '';
}

function loadResults(): Record<string, unknown> {
  return readJSON<Record<string, unknown>>(RESULTS_FILE) ?? {};
}

function record(key: string, value: unknown): void {
  const f = loadResults();
  f[key] = value;
  fs.writeFileSync(RESULTS_FILE, JSON.stringify(f, null, 2));
}

/** Runs `fn`, recording either its result or `{ error }` under `key`; never throws past this. */
async function phase<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    const result = await fn();
    record(key, result);
    return result;
  } catch (err) {
    record(key, { error: err instanceof Error ? err.message : String(err) });
    return undefined;
  }
}

suite('Live TUI sessions spike (bw-eptd.1)', function () {
  this.timeout(30 * 60 * 1000);

  test('hidden terminal mechanics, real claude status transitions, multi-line input, resume, idle footprint', async () => {
    assert.ok(DIR, 'run through scripts/spike/live-tui/run.js, which sets BW_SPIKE_DIR');
    const cwd = mkScratchDir('bw-spike-live-tui-');

    // --- (a) hideFromUser mechanics: no claude involved, no cost, cheap and fast. ---
    await phase('a_hiddenMechanics', async () => {
      const before = vscode.window.terminals.length;
      const t = vscode.window.createTerminal({ name: 'bead spike-live-tui-a', hideFromUser: true });
      const afterCreate = vscode.window.terminals.includes(t);
      t.sendText('echo hidden-ok', true);
      await sleep(1500);
      const pid = await t.processId;
      t.show();
      await sleep(500);
      const activeAfterShow = vscode.window.activeTerminal === t;
      const inListAfterShow = vscode.window.terminals.includes(t);
      t.hide();
      await sleep(500);
      const activeAfterHide = vscode.window.activeTerminal === t;
      const inListAfterHide = vscode.window.terminals.includes(t);
      t.dispose();
      await sleep(500);
      const inListAfterDispose = vscode.window.terminals.includes(t);
      return {
        terminalsBeforeCreate: before,
        appearsInWindowTerminalsWhileHidden: afterCreate,
        processId: pid,
        activeAfterShow,
        inListAfterShow,
        activeAfterHide,
        inListAfterHide,
        inListAfterDispose,
      };
    });

    // --- Launch the real interactive claude the main experiments share, hidden from the start, never shown. ---
    // Observed in this spike: claude's own pre-".json" startup handshake occasionally stalls
    // indefinitely (a live, memory-resident process that never completes it) independent of host
    // CPU load or network reachability at the time -- retrying with a fresh terminal recovers.
    let terminal = vscode.window.createTerminal({ name: 'bead spike-live-tui', cwd, hideFromUser: true });
    terminal.sendText('claude --permission-mode manual --setting-sources "project,local"', true);
    let launchSession: ClaudeSessionFile | undefined;
    let launchAttempts = 1;
    for (; ; launchAttempts++) {
      try {
        launchSession = await waitForClaudeSession(cwd, 90_000);
        break;
      } catch (err) {
        if (launchAttempts >= 2) throw err;
        terminal.dispose();
        await sleep(1000);
        terminal = vscode.window.createTerminal({ name: 'bead spike-live-tui', cwd, hideFromUser: true });
        terminal.sendText('claude --permission-mode manual --setting-sources "project,local"', true);
      }
    }
    if (!launchSession) throw new Error('unreachable: loop always assigns or throws');
    const confirmedLaunchSession: ClaudeSessionFile = launchSession;
    await phase('launchAttempts', async () => launchAttempts);
    await phase('launch', async () => ({ pid: confirmedLaunchSession.pid, sessionId: confirmedLaunchSession.sessionId, initialStatus: confirmedLaunchSession.status, raw: confirmedLaunchSession }));
    // Give it a moment to settle at its prompt before the first real turn.
    await sleep(3000);

    // --- (b1) a plain turn with no tool use: baseline for "ends with no handoff pending". ---
    await phase('b1_plainReply', async () => {
      terminal.sendText('Reply with exactly the single word READY and nothing else. Do not call any tools.', true);
      const timeline = observeStatusSync();
      return timeline;
      async function observeStatusSync() {
        return observeStatus(cwd, 20_000);
      }
    });

    // --- (b2) a permission prompt: a Bash call under manual mode, which must ask. ---
    await phase('b2_permissionPrompt', async () => {
      terminal.sendText('Run the bash command: echo permission-test -- use your Bash tool to run it right now, do not ask me first in words, just call the tool.', true);
      const timeline = await observeStatus(cwd, 15_000);
      // Try to resolve it: bare Enter (accept the highlighted/default choice) first.
      terminal.sendText('', true);
      const afterEnter = await observeStatus(cwd, 8_000);
      let resolvedBy = 'enter';
      let after = afterEnter;
      if (afterEnter[afterEnter.length - 1]?.status === 'waiting') {
        terminal.sendText('1', true);
        after = await observeStatus(cwd, 8_000);
        resolvedBy = '1-enter';
      }
      return { askedTimeline: timeline, resolution: { resolvedBy, timeline: after } };
    });
    await sleep(3000);

    // --- (b3) AskUserQuestion: the tool built for asking, not the permission system. ---
    await phase('b3_askUserQuestion', async () => {
      terminal.sendText(
        'Use the AskUserQuestion tool right now to ask me to choose between two options, "Red" and "Blue", for a test. Do not say anything else first.',
        true,
      );
      const timeline = await observeStatus(cwd, 15_000);
      terminal.sendText('', true); // accept the highlighted/first option
      const afterEnter = await observeStatus(cwd, 8_000);
      let resolvedBy = 'enter';
      let after = afterEnter;
      if (afterEnter[afterEnter.length - 1]?.status === 'waiting') {
        terminal.sendText('Red', true);
        after = await observeStatus(cwd, 8_000);
        resolvedBy = 'typed-Red-enter';
      }
      return { askedTimeline: timeline, resolution: { resolvedBy, timeline: after } };
    });
    await sleep(3000);

    // --- (b4) a plain-text question in prose, no tool call: does status distinguish this from b1? ---
    await phase('b4_plainTextQuestion', async () => {
      terminal.sendText(
        'Do not call any tools. Just reply with one short plain-English question asking me what my favourite colour is, then stop -- nothing else.',
        true,
      );
      const timeline = await observeStatus(cwd, 15_000);
      // Answer it in prose so the session returns to a normal idle turn end for what follows.
      terminal.sendText('Green. Please just reply with the single word OK now.', true);
      const after = await observeStatus(cwd, 15_000);
      return { askedTimeline: timeline, answerTimeline: after };
    });
    await sleep(3000);

    // --- (c) multi-line sendText into an idle session: one turn, or several? ---
    await phase('c_multilineSendText', async () => {
      const before = fs.statSync(transcriptPath(claudeConfigDir(), cwd, confirmedLaunchSession.sessionId), { throwIfNoEntry: false })?.size ?? 0;
      const multiline = 'Line one of a test.\nLine two of a test.\nReply with exactly the single word MULTI once you have received all three lines, nothing else.';
      terminal.sendText(multiline, true);
      const timeline = await observeStatus(cwd, 20_000);
      const tp = transcriptPath(claudeConfigDir(), cwd, confirmedLaunchSession.sessionId);
      let newText = '';
      try {
        const buf = fs.readFileSync(tp, 'utf8');
        newText = buf.length > before ? buf.slice(before) : buf;
      } catch {
        /* no transcript yet */
      }
      const userLines = newText
        .split('\n')
        .filter((l) => l.includes('"type":"user"'))
        .length;
      return { timeline, transcriptBytesBefore: before, newUserEntryLinesSeen: userLines, repliedMulti: newText.includes('MULTI') };
    });
    await sleep(2000);

    // --- end this session normally, then resume it in a brand-new hidden terminal. ---
    const sessionIdForResume = confirmedLaunchSession.sessionId;
    terminal.sendText('/exit', true);
    await sleep(4000);
    const resumeCwd = cwd; // same workspace, new terminal, new pid
    const resumeTerminal = vscode.window.createTerminal({ name: 'bead spike-live-tui-resume', cwd: resumeCwd, hideFromUser: true });
    await phase('d_resume', async () => {
      const tp = transcriptPath(claudeConfigDir(), resumeCwd, sessionIdForResume);
      const beforeSize = fs.statSync(tp, { throwIfNoEntry: false })?.size ?? 0;
      resumeTerminal.sendText(`claude --resume ${sessionIdForResume} --permission-mode manual --setting-sources "project,local"`, true);
      const resumed = await waitForClaudeSession(resumeCwd, 60_000);
      await sleep(3000);
      resumeTerminal.sendText('In one word: what did I ask you to reply with in the very first message of this conversation? Answer with just that word.', true);
      await observeStatus(resumeCwd, 20_000);
      let afterText = '';
      try {
        afterText = fs.readFileSync(tp, 'utf8').slice(beforeSize);
      } catch {
        /* nothing written */
      }
      return {
        resumedSessionId: resumed.sessionId,
        sameSessionId: resumed.sessionId === sessionIdForResume,
        transcriptGrew: afterText.length > 0,
        repliedReady: afterText.includes('READY'),
      };
    });
    resumeTerminal.sendText('/exit', true);
    await sleep(2000);

    // --- (e) memory/CPU footprint of several idle sessions, vs maxSessions' default of 30. ---
    await phase('e_idleFootprint', async () => {
      const N = 5;
      const pids: number[] = [];
      const terminals: vscode.Terminal[] = [];
      for (let i = 0; i < N; i++) {
        const idleCwd = mkScratchDir(`bw-spike-live-tui-idle${i}-`);
        const t = vscode.window.createTerminal({ name: `bead spike-live-tui-idle${i}`, cwd: idleCwd, hideFromUser: true });
        terminals.push(t);
        t.sendText('claude --permission-mode manual --setting-sources "project,local"', true);
        const s = await waitForClaudeSession(idleCwd, 60_000);
        t.sendText('Reply with exactly the single word OK and nothing else.', true);
        await observeStatus(idleCwd, 15_000);
        pids.push(s.pid);
      }
      await sleep(3000); // settle fully idle
      const json = runPowerShell(`Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64,CPU | ConvertTo-Json`);
      terminals.forEach((t) => {
        t.sendText('/exit', true);
      });
      await sleep(2000);
      terminals.forEach((t) => t.dispose());
      let parsed: unknown;
      try {
        parsed = JSON.parse(json);
      } catch {
        parsed = { raw: json };
      }
      return { pidCount: pids.length, processes: parsed };
    });

    terminal.dispose();
  });
});
