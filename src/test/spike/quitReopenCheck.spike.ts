/**
 * Second half of the full-quit-and-reopen spike: run after a fresh @vscode/test-electron launch
 * against the SAME profile and workspace quitReopenCreate.spike.ts used. Records whether the
 * `bead <id>` terminal tab came back, and whether it is the same OS process (reattach) or a new
 * one (revive) -- see docs/design/lite-v0.md#session-persistence-across-reload-bw-bhmc3.
 */
import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DIR = process.env.BW_SPIKE_DIR ?? '';
const TERMINAL_NAME = 'bead spike-quit';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function pidAlive(pid: number): boolean {
  if (process.platform !== 'win32') {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
  const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH']);
  return r.stdout.toString().includes(String(pid));
}

suite('Quit+reopen persistence spike, check (bw-gjbv)', function () {
  this.timeout(2 * 60 * 1000);

  test('check what came back after a full quit and relaunch', async () => {
    assert.ok(DIR, 'run through scripts/spike/run-reload-spike.js, which sets BW_SPIKE_DIR');
    const beforeFile = path.join(DIR, 'quit-before.json');
    assert.ok(fs.existsSync(beforeFile), 'quitReopenCreate.spike.ts must run first');
    const before = JSON.parse(fs.readFileSync(beforeFile, 'utf8')) as {
      pid: number;
      vscodeVersion: string;
      startedAt: string;
    };
    await sleep(2000); // let the window finish restoring terminal tabs, if it does at all
    const terminal = vscode.window.terminals.find((t) => t.name === TERMINAL_NAME);
    const afterPid = terminal ? await terminal.processId : undefined;
    const result = {
      scenario: 'quit-reopen' as const,
      vscodeVersion: before.vscodeVersion,
      recordedAt: new Date().toISOString(),
      terminalPresentAfterReopen: terminal !== undefined,
      pidBeforeQuit: before.pid,
      pidAfterReopen: afterPid ?? null,
      samePid: terminal !== undefined && afterPid === before.pid,
      oldPidStillRunningPerTasklist: pidAlive(before.pid),
    };
    fs.writeFileSync(path.join(DIR, 'quit-result.json'), JSON.stringify(result, null, 2));
  });
});
