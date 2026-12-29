'use strict';

// Loaded via --extensionTestsPath into the probe's Extension Development Host (../../run.js), with the fresh repo as the
// open folder and only the packaged VSIX installed. `vscode` resolves only inside that host. Facts and per-stage results
// are written to BW_HERMETIC_RESULT (a JSON file) after every step, so run.js can report how far a phase got even when this
// process is killed; a thrown error before the flow starts fails the `activate` stage.
//
// Two phases (BW_HERMETIC_PHASE), because a window started for extension tests keeps its state in memory and refuses every
// dialog, while the first Sling of an installation shows a modal disclosure:
//   prepare  activate, then setup and create-bead, through the extension's own commands and the installed scripts
//   merge    activate again, then Merge on the bead the normal window (run.js, over the sling pipe) took to Ready to merge
// Sling, handoff and verify run in between, in a normal window the run drives from outside (../../drive.js). The one thing
// replaced anywhere is the Claude Code session: `beadweaver.lite.sessionCommand` runs the stand-in agent
// (../../agent/standin.js). Whether a real session follows the command file is the separate `real-session` stage.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const vscode = require('vscode');
const { sleep, waitFor } = require('../../drive.js');
const { EXTENSION_ID } = require('../../lib.js');

const first = (e, n = 4) => String(e && e.message ? e.message : e).split('\n').slice(0, n).join(' | ');

/** bd's own JS on Windows (the shim is a .cmd, which spawn cannot run without a shell that would mangle arguments), else `bd`. */
function bdCommand() {
  if (process.platform !== 'win32') return ['bd', []];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
    if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) return [process.execPath, [js]];
  }
  return ['bd', []];
}

function bd(cwd, args) {
  const [cmd, pre] = bdCommand();
  const r = spawnSync(cmd, [...pre, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, shell: cmd === 'bd' && process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`bd ${args.join(' ')} exit ${r.status}: ${(r.stdout || '') + (r.stderr || '')}`);
  return r.stdout;
}

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function showBead(cwd, id) {
  const j = JSON.parse(bd(cwd, ['show', id, '--json']));
  return Array.isArray(j) ? j[0] : j;
}

exports.run = async function run() {
  const out = process.env.BW_HERMETIC_RESULT;
  const phase = process.env.BW_HERMETIC_PHASE || 'prepare';
  const facts = { phase, flow: {} };
  const flush = () => out && fs.writeFileSync(out, JSON.stringify(facts, null, 2));

  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  if (!ext) throw new Error('beadweaver is not among the installed extensions: was the VSIX installed into the isolated extensions directory?');
  facts.extensionPath = ext.extensionUri.fsPath;
  const api = await ext.activate();
  if (!ext.isActive) throw new Error('beadweaver.activate() returned but isActive is still false');

  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!folder) throw new Error('the host opened no workspace folder');
  facts.workspace = folder;
  facts.homedir = os.homedir();
  if (process.env.BW_HERMETIC_HOME && path.resolve(facts.homedir) !== path.resolve(process.env.BW_HERMETIC_HOME)) {
    throw new Error(`os.homedir() is ${facts.homedir}, not the isolated home ${process.env.BW_HERMETIC_HOME}`);
  }
  if (process.env.BW_HERMETIC_FORBIDDEN && ext.extensionUri.fsPath.toLowerCase().startsWith(process.env.BW_HERMETIC_FORBIDDEN.toLowerCase())) {
    throw new Error(`the extension loaded from ${ext.extensionUri.fsPath}, inside the Beadweaver checkout`);
  }

  // Give the cockpit's first reconcile and view providers a moment, then see which of the extension's commands exist.
  await sleep(4000);
  const commands = await vscode.commands.getCommands(true);
  facts.commands = commands.filter((c) => c.startsWith('beadweaver.')).length;
  if (facts.commands === 0) throw new Error('no beadweaver.* command is registered after activation');

  // Activation alone adds nothing to the repo's tracked or untracked files (setup is a separate, explicit step).
  facts.status = git(folder, ['status', '--porcelain']);
  flush();

  const stage = async (id, fn) => {
    try {
      facts.flow[id] = { status: 'ok', note: (await fn()) ?? '' };
    } catch (e) {
      facts.flow[id] = { status: 'fail', note: first(e) };
    }
    flush();
    return facts.flow[id].status === 'ok';
  };
  const labelsOf = (b) => b.labels ?? [];

  if (phase === 'prepare') {
    // setup: the page opens, and the installed gate-commands script (what "Set up verification" tells a session to run)
    // records the verify commands under the home folder. Neither may write anything into the repo.
    if (!(await stage('setup', async () => {
      await vscode.commands.executeCommand('beadweaver.chooseSetup');
      const script = path.join(ext.extensionUri.fsPath, 'scripts', 'set-gate-commands.js');
      if (!fs.existsSync(script)) throw new Error(`the installed extension has no ${path.relative(ext.extensionUri.fsPath, script)}`);
      const r = spawnSync('node', [script, folder, '--', 'node check.js'], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`set-gate-commands exit ${r.status}: ${(r.stdout || '') + (r.stderr || '')}`);
      const status = git(folder, ['status', '--porcelain']);
      if (status !== '') throw new Error(`setup left changes in the repo: ${JSON.stringify(status)}`);
      return `gate commands recorded (${(r.stdout || '').trim().split('\n')[0]}); the repo is unchanged`;
    }))) return;

    // create-bead: the Create form opens from its command; the bead itself is made with bd, as the form's own write is.
    await stage('create-bead', async () => {
      await vscode.commands.executeCommand('beadweaver.createIssue');
      const created = JSON.parse(bd(folder, ['create', '--title', 'Add hello.txt', '--type', 'task', '--priority', '2', '--description', 'Add a file hello.txt that holds the word hi.', '--acceptance', 'hello.txt is on master and holds the text hi', '--json']));
      const id = (Array.isArray(created) ? created[0] : created).id;
      if (!id) throw new Error(`bd create returned no id: ${JSON.stringify(created)}`);
      facts.beadId = id;
      flush();
      await waitFor(`the extension to list ${id}`, 60000, async () => {
        await api.snapshot.invalidate?.();
        return (await api.snapshot.get()).some((i) => i.id === id);
      });
      return `${id} created and listed by the extension`;
    });
    return;
  }

  // merge: the queue squash-merges onto master, pushes, records merged_commit and closes the bead.
  const id = process.env.BW_HERMETIC_BEAD;
  await stage('merge', async () => {
    if (!id) throw new Error('no bead to merge (BW_HERMETIC_BEAD is empty)');
    await vscode.commands.executeCommand('beadweaver.mergeBead', id);
    const b = await waitFor(`${id} to be closed by the merge queue`, 240000, async () => {
      const now = showBead(folder, id);
      if (now.status === 'closed') return now;
      const stuck = labelsOf(now).includes('dispatch-waiting');
      return stuck ? { giveUp: `${id} went to dispatch-waiting: ${now.metadata?.failure_reason ?? 'no failure_reason recorded'}` } : undefined;
    });
    // The queue lands on origin's master and pushes: that is where the change must be. What it leaves of the user's own local
    // master is reported as an observation, not judged here.
    git(folder, ['fetch', 'origin', 'master']);
    const tip = git(folder, ['rev-parse', 'origin/master']);
    const onOrigin = git(folder, ['show', 'origin/master:hello.txt']);
    if (onOrigin !== 'hi') throw new Error(`origin/master:hello.txt is ${JSON.stringify(onOrigin)}, not "hi"`);
    const recorded = String(b.metadata?.merged_commit ?? '');
    if (recorded === '' || !(tip.startsWith(recorded) || recorded.startsWith(tip))) throw new Error(`merged_commit is ${JSON.stringify(recorded)} but origin/master is ${tip}`);
    const observations = [];
    const files = git(folder, ['diff-tree', '--no-commit-id', '--name-only', '-r', tip]).split('\n').filter(Boolean);
    const extra = files.filter((f) => f !== 'hello.txt');
    if (extra.length > 0) observations.push(`the squash commit on origin/master holds ${extra.length} file(s) that are not the bead's work (${extra.slice(0, 4).join(', ')}${extra.length > 4 ? ', …' : ''}): the repo's own unpushed commit(s) on master were published under the bead's title`);
    const [ahead, behind] = git(folder, ['rev-list', '--left-right', '--count', 'master...origin/master']).split(/\s+/).map(Number);
    if (behind > 0) observations.push(`local master is ${ahead} ahead and ${behind} behind origin/master after the merge: the merge did not update it${ahead > 0 ? ' and it cannot fast-forward' : ''}`);
    facts.observations = observations;
    return `closed; origin/master ${tip.slice(0, 9)} holds hello.txt and equals merged_commit${observations.length ? `. OBSERVED: ${observations.join('. OBSERVED: ')}` : ''}`;
  });
};
