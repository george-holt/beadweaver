/**
 * First half of the full-quit-and-reopen half of the spike (docs/design/lite-v0.md#session-
 * persistence-across-reload-bw-bhmc3, step 4). Opens a `bead <id>` terminal and records its pid;
 * the process then quits normally when this mocha run ends (the test harness closes the whole
 * app). scripts/spike/run-reload-spike.js then relaunches the same profile/workspace and runs
 * quitReopenCheck.spike.ts to see what, if anything, came back.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DIR = process.env.BW_SPIKE_DIR ?? '';
const TERMINAL_NAME = 'bead spike-quit';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

suite('Quit+reopen persistence spike, create (bw-gjbv)', function () {
  this.timeout(2 * 60 * 1000);

  test('open the terminal and record its pid before quitting', async () => {
    assert.ok(DIR, 'run through scripts/spike/run-reload-spike.js, which sets BW_SPIKE_DIR');
    const terminal = vscode.window.createTerminal({ name: TERMINAL_NAME });
    terminal.show();
    await sleep(1500);
    const pid = await terminal.processId;
    assert.ok(pid, 'terminal did not report a processId');
    fs.writeFileSync(
      path.join(DIR, 'quit-before.json'),
      JSON.stringify({ pid, vscodeVersion: vscode.version, startedAt: new Date().toISOString() }),
    );
  });
});
