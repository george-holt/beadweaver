/**
 * Empirical answer to docs/design/lite-v0.md#session-persistence-across-reload-bw-bhmc3: does a
 * `bead <id>` terminal's underlying shell process survive `Developer: Reload Window` on Windows?
 * Driven by scripts/spike/run-reload-spike.js against a real VS Code launched by
 * @vscode/test-electron -- a separate process from this agent's own session, which is the part
 * the doc's "an agent cannot reload the window it runs in" does not rule out.
 *
 * This only records the pid before reloading. Whether it survives is checked by the driver
 * script from OUTSIDE this process after the whole launched Code instance ends: triggering
 * `workbench.action.reloadWindow` under this test harness does not resume this extension host
 * with a phase 2 (confirmed empirically -- see docs/design/lite-v0.md) -- it ends the whole run,
 * so nothing inside this process can observe what happens afterward. The external, OS-level
 * check (`tasklist`/`kill -0` on the recorded pid) does not depend on that.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DIR = process.env.BW_SPIKE_DIR ?? '';
const PHASE_FILE = path.join(DIR, 'reload-phase1.json');
const TERMINAL_NAME = 'bead spike-reload';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

suite('Reload persistence spike (bw-gjbv)', function () {
  this.timeout(2 * 60 * 1000);

  test('open the terminal, record its pid, then reload', async () => {
    assert.ok(DIR, 'run through scripts/spike/run-reload-spike.js, which sets BW_SPIKE_DIR');
    const terminal = vscode.window.createTerminal({ name: TERMINAL_NAME });
    terminal.show();
    await sleep(1500); // let the shell spawn before reading its pid
    const pid = await terminal.processId;
    assert.ok(pid, 'terminal did not report a processId');
    fs.writeFileSync(
      PHASE_FILE,
      JSON.stringify({ pid, vscodeVersion: vscode.version, startedAt: new Date().toISOString() }),
    );
    await sleep(500);
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
    // Whatever happens next (in-place reload, or the whole app ending) is checked externally by
    // the driver script via the recorded pid; nothing past this point is required to resolve.
    await sleep(60_000);
  });
});
