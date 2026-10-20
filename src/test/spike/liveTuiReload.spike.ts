/**
 * bw-eptd.1, part (d): does a real `claude` process, running as the child of a `hideFromUser`
 * terminal's shell, survive `Developer: Reload Window`? Same technique as reload.spike.ts
 * (bw-gjbv): this only records state before reloading; the OS-level pid check after the whole
 * launched Code instance ends is done by the driver script (scripts/spike/live-tui/run.js),
 * outside this process, for the same reason reload.spike.ts gives (triggering the reload does
 * not resume this extension host with a later phase -- it ends the whole run).
 *
 * What is NEW here versus bw-gjbv's own reload.spike.ts (a plain shell, no child process): this
 * terminal is `hideFromUser`, and its shell runs a real interactive `claude`, so the recorded pid
 * is claude's own (a child of the shell), not the shell's.
 */
import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

const DIR = process.env.BW_SPIKE_DIR ?? '';
const PHASE_FILE = path.join(DIR, 'live-tui-reload-phase1.json');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// Compiled to out/test/spike/liveTuiReload.spike.js, so three levels up is the worktree root --
// same convention scripts/spike/live-tui/run.js uses from its own location.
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
}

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
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as ClaudeSessionFile;
      if (typeof data.cwd === 'string' && normalizePath(data.cwd) === target) {
        return data;
      }
    } catch {
      /* not a session file we can parse; skip */
    }
  }
  return undefined;
}

function pidAlive(pid: number): boolean {
  const r = cp.spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH']);
  return r.stdout.toString().includes(String(pid));
}

/** claude restarts itself once on Windows at launch: an initial pid writes its own session file
 *  then exits, and a second pid (also a direct child of the shell) takes over as the real,
 *  long-running session. A cwd match on the now-dead first pid must not be returned. */
async function waitForClaudeSession(cwd: string, timeoutMs: number): Promise<ClaudeSessionFile> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = findClaudeSession(cwd);
    if (s && pidAlive(s.pid)) return s;
    await sleep(500);
  }
  throw new Error(`no ~/.claude/sessions/*.json appeared for cwd ${cwd} within ${timeoutMs}ms`);
}

suite('Live TUI reload-survival spike (bw-eptd.1)', function () {
  this.timeout(6 * 60 * 1000);

  test('a hidden terminal running real claude, pid recorded, then reload', async () => {
    assert.ok(DIR, 'run through scripts/spike/live-tui/run.js, which sets BW_SPIKE_DIR');
    const cwd = mkScratchDir('bw-spike-live-tui-reload-');
    const terminalsBeforeCreate = vscode.window.terminals.length;
    const terminal = vscode.window.createTerminal({ name: 'bead spike-live-tui-reload', cwd, hideFromUser: true });
    const appearsInWindowTerminalsWhileHidden = vscode.window.terminals.includes(terminal);
    terminal.sendText('claude --permission-mode manual --setting-sources "project,local"', true);
    const session = await waitForClaudeSession(cwd, 90_000);
    const shellPid = await terminal.processId;

    fs.writeFileSync(
      PHASE_FILE,
      JSON.stringify({
        vscodeVersion: vscode.version,
        recordedAt: new Date().toISOString(),
        cwd,
        shellPid,
        claudePid: session.pid,
        claudeSessionId: session.sessionId,
        terminalsBeforeCreate,
        appearsInWindowTerminalsWhileHidden,
      }),
    );
    await sleep(1000);
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
    // Whatever happens next is checked externally (OS-level pid check) by the driver script.
    await sleep(60_000);
  });
});
