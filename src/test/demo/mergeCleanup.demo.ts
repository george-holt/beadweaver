/**
 * Live-host check for bw-yrka, driven by scripts/demo/run-merge-cleanup-demo.js: after a dispatched
 * bead that is ready to merge is merged through the real cockpit command (`beadweaver.mergeBead`),
 * its worktree -- including a leftover `node_modules.asar` file standing in for the one a real
 * `npm test` downloads (bw-ajmk) -- is gone, and the bead never carries `dispatch-cleanup-pending`.
 * Everything is observed through `bd` against the real bd store while the one extension-host
 * process this test runs in stays up throughout: no restart, matching the acceptance criterion.
 */

import * as assert from 'assert';
import { execFile, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const BEAD = process.env.BW_DEMO_BEAD ?? '';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node (same as reviewAtMerge.demo.ts). */
function bd(...args: string[]): Promise<string> {
  let cmd = 'bd';
  let pre: string[] = [];
  if (process.platform === 'win32') {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
      if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) {
        cmd = 'node';
        pre = [js];
        break;
      }
    }
  }
  return new Promise((resolve, reject) => {
    execFile(cmd, [...pre, ...args], { cwd: DEMO, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error(`bd ${args.join(' ')} failed: ${stderr || err.message}`)) : resolve(stdout),
    );
  });
}

interface Shown {
  status: string;
  labels?: string[];
  metadata?: Record<string, unknown>;
}
async function show(id: string): Promise<Shown> {
  const v = JSON.parse(await bd('show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}
const hasLabel = async (id: string, label: string) => ((await show(id)).labels ?? []).includes(label);

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 180_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch {
      // bd briefly locked: try again
    }
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const notices: string[] = [];

suite('A merged bead worktree is cleaned up live, no restart needed (bw-yrka)', function () {
  this.timeout(240_000);

  suiteSetup(async () => {
    assert.ok(DEMO && BEAD, 'run through scripts/demo/run-merge-cleanup-demo.js');
    const win = vscode.window as unknown as { showInformationMessage: (...a: unknown[]) => Thenable<unknown>; showWarningMessage: (...a: unknown[]) => Thenable<unknown> };
    for (const key of ['showInformationMessage', 'showWarningMessage'] as const) {
      const original = win[key].bind(vscode.window);
      win[key] = (message: unknown, ...rest: unknown[]) => {
        if (typeof message === 'string') notices.push(`${key}: ${message}`);
        // VS Code refuses modal dialogs in an extension-test run ("DialogService: refused to show dialog in tests"), so
        // the one-time first-session disclosure (dispatchCommands.ts confirmDispatchPolicy, bw-cgns) is answered
        // Continue, as reviewAtMerge.demo.ts and promoDialogs.ts do. Without this the sling is never started (bw-avaq).
        if (key === 'showWarningMessage' && typeof message === 'string' && /^Before Beadweaver starts its first AI session$/.test(message)) {
          return Promise.resolve('Continue');
        }
        return original(message as string, ...(rest as []));
      };
    }
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(2000);
  });

  test('sling, merge, and the worktree -- asar residue included -- is gone with no cleanup-pending label', async () => {
    await vscode.commands.executeCommand('beadweaver.startBatch', [BEAD]);
    try {
      await until(`${BEAD} ready to merge`, async () => hasLabel(BEAD, 'dispatch-needs-merge'));
    } catch (e) {
      // A refused sling shows only as a toast; without this a failure reads as a bare timeout (bw-avaq).
      console.log('Notifications seen before the timeout:\n' + notices.join('\n'));
      throw e;
    }
    assert.ok(!(await hasLabel(BEAD, 'dispatch-failed')), 'the scripted session should hand off done, not fail verify');

    const wt = (await show(BEAD)).metadata?.git_worktree_path;
    assert.ok(typeof wt === 'string' && wt, 'the bead has a worktree once it is ready to merge');
    const worktree = wt as string;
    assert.ok(fs.existsSync(worktree), `worktree exists before merge: ${worktree}`);

    // A real worktree's .gitignore (inherited from the project) excludes .vscode-test/, so a real `npm
    // test` download never makes the worktree look dirty to git. bw-demo's fixture repo has no such
    // .gitignore, so add and commit one before adding the stand-in archive, or worktreeDirty (mergeGit.ts)
    // would refuse the cleanup for an unrelated reason (an untracked file) and this check would prove nothing.
    fs.writeFileSync(path.join(worktree, '.gitignore'), '.vscode-test/\n');
    execFileSync('git', ['add', '.gitignore'], { cwd: worktree });
    execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', 'commit', '-q', '-m', 'ignore .vscode-test'], { cwd: worktree });

    // Stand in for what a real `npm test` leaves behind (bw-ajmk): a node_modules.asar file nested
    // under .vscode-test, which Electron's patched fs locks open once stat/readdir touches it.
    const asarDir = path.join(worktree, '.vscode-test', 'vscode-win32-x64-archive', 'resources', 'app');
    fs.mkdirSync(asarDir, { recursive: true });
    fs.writeFileSync(path.join(asarDir, 'node_modules.asar'), 'stand-in archive');

    await vscode.commands.executeCommand('beadweaver.mergeBead', BEAD);
    await until(`${BEAD} closed`, async () => (await show(BEAD)).status === 'closed');
    await sleep(3000); // let a cleanup-pending retry settle before judging the end state

    console.log('Notifications seen during the run:\n' + notices.join('\n'));
    console.log(`Labels after merge: ${((await show(BEAD)).labels ?? []).join(', ') || '(none)'}`);

    // No restart happened between sling and this assertion: one extension-host process throughout.
    assert.ok(!fs.existsSync(worktree), `worktree removed after merge, asar file included: ${worktree}`);
    assert.ok(!(await hasLabel(BEAD, 'dispatch-cleanup-pending')), `${BEAD} must not be left with dispatch-cleanup-pending`);
  });
});
