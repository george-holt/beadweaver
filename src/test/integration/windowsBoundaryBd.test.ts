import * as assert from 'assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readLocalEvents } from '../../backend/localEvents';
import { confinedConfigDir, confinePlan } from '../../dispatch/windowsBoundary';
import { bdAvailable, bdCommand, bdSpawn } from '../fakes/realBd';

/**
 * bw-dtnt: a session under the Windows boundary records its progress phases and takes bd's workspace gate. The real
 * launcher (compiled here) around the real phase script and the real bd, on a scratch repo with a plan made by
 * confinePlan, as a launch makes it. Windows only; skipped when bd is absent.
 */
const REPO = path.join(__dirname, '..', '..', '..');
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false', BD_NO_METRICS: '1' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

for (const mode of ['embedded', 'server'] as const) suite(`the Windows boundary: phases and bd, ${mode} store (bw-dtnt)`, function () {
  this.timeout(180000);
  let root = '';
  let main = '';
  let worktree = '';
  let id = '';
  let launcher = '';
  let planFile = '';
  let env: NodeJS.ProcessEnv = {};

  const confined = (program: string, ...args: string[]) =>
    spawnSync(launcher, ['--plan', planFile, '--', program, ...args], { cwd: worktree, env, encoding: 'utf8' });

  suiteSetup(function () {
    if (process.platform !== 'win32' || !bdAvailable() || (mode === 'server' && spawnSync('dolt', ['version']).status !== 0)) {
      console.log('SKIPPED: not Windows, or bd or dolt is not installed');
      this.skip();
    }
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-dtnt-')));
    const home = path.join(root, 'home');
    fs.mkdirSync(home);
    env = { ...process.env, ...ENV, HOME: home, USERPROFILE: home };
    main = path.join(root, 'main');
    fs.mkdirSync(main);
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'config', 'user.email', 't@example.com');
    git(main, 'config', 'user.name', 't');
    const bd = (...args: string[]) => {
      const r = bdSpawn(args, { cwd: main, env });
      assert.strictEqual(r.status, 0, `bd ${args.join(' ')}: ${r.stderr}`);
      return r.stdout.trim();
    };
    bd('init', ...(mode === 'server' ? ['--server'] : []), '--prefix', 'zz', '--quiet', '--skip-hooks', '--non-interactive');
    id = bd('create', 'hello', '--silent');
    git(main, 'add', '-A');
    if (git(main, 'status', '--porcelain')) {
      git(main, 'commit', '-qm', 'init'); // bd init may already have committed its files
    }
    worktree = path.join(main, '.beads', 'worktrees', id);
    git(main, 'worktree', 'add', '-q', '-b', `bead/${id}`, worktree);
    fs.mkdirSync(path.join(worktree, '.beads'), { recursive: true });
    fs.writeFileSync(path.join(worktree, '.beads', 'redirect'), `${path.join(main, '.beads').replace(/\\/g, '/')}\n`);

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const build = require(path.join(REPO, 'scripts', 'launcher', 'build.js')) as { buildLauncher(outDir: string): string };
    const bwHome = path.join(root, 'bw-home');
    launcher = build.buildLauncher(path.join(bwHome, 'bin'));
    const sandbox = path.join(bwHome, 'sandbox');
    const plan = confinePlan({
      beadId: id,
      worktree,
      beadsDir: path.join(main, '.beads'),
      scratch: path.join(sandbox, 'tmp', id),
      configDir: confinedConfigDir(bwHome),
      npmCache: path.join(sandbox, 'npm-cache'),
      gitRoot: path.join(sandbox, 'git'),
    });
    planFile = path.join(bwHome, 'bin', 'plan.txt');
    fs.writeFileSync(planFile, `${plan.lines.join('\n')}\n`);
  });

  suiteTeardown(() => {
    if (!root) {
      return;
    }
    if (mode === 'server') {
      bdSpawn(['dolt', 'stop'], { cwd: main, env });
    }
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // a Windows file lock on the scratch repo is not a test failure
    }
  });

  test('the phase script records a phase that reads back', () => {
    const r = confined(process.execPath, path.join(REPO, 'scripts', 'dispatch', 'phase.js'), id, 'scope');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /could not record/);
    const events = readLocalEvents(main, id).map((c) => c.text);
    assert.ok(events.some((t) => t.includes('"scope"')), `${events.join('\n')}\n${r.stderr}`);
  });

  test('bd reads and writes without a workspace gate warning', () => {
    for (const args of [['show', id], ['update', id, '--notes', 'from inside'], ['show', id]]) {
      const r = confined(bdCommand().command, ...args);
      assert.strictEqual(r.status, 0, `bd ${args[0]}: ${r.stdout}${r.stderr}`);
      assert.ok(!/workspace gate|ungated/.test(r.stdout + r.stderr), `bd ${args[0]}: ${r.stderr}`);
    }
    assert.match(bdSpawn(['show', id], { cwd: main, env }).stdout, /from inside/);
  });

  test("only this bead's event log and the gate lock are opened in the store, and no other bead's log", () => {
    const beads = path.join(main, '.beads');
    const other = path.join(beads, 'bw-events', 'zz-other.jsonl');
    fs.writeFileSync(other, '');
    const script = 'const fs=require("fs");for(const f of process.argv.slice(1)){try{fs.appendFileSync(f,"x");console.log("ok")}catch(e){console.log(e.code)}}';
    const r = confined(process.execPath, '-e', script, other, path.join(beads, 'bw-events', 'zz-new.jsonl'), path.join(beads, 'config.yaml'));
    assert.strictEqual(r.stdout.trim().replace(/\r/g, ''), 'EPERM\nEPERM\nEPERM', r.stderr);
  });
});
