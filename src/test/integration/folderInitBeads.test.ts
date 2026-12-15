import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { outsideBeadsDir } from '../../backend/repositoryPath';
import type { DependencyPorts } from '../../views/setupChecks';
import { saveChoice, type SetupDeps } from '../../views/setupSave';
import { bdAvailable } from '../fakes/realBd';

/**
 * bw-yqgh: a Save on the setup page in a git folder with no store runs the real `bd init` with the chosen id prefix.
 * Shared setup mode is gone (bw-egej.7, "A bead store belongs to one person"): both choices make the same local store
 * with no remote and no bd git hooks, and nothing of it is tracked or committed. Real git and bd in temp folders with a
 * temp HOME and git config (docs/testing.md); never the real home, bw-demo or the live store.
 */

const present: DependencyPorts = {
  git: async () => 'git version 2.51.0',
  bd: async () => 'bd version 1.3.1 (abc)',
  claude: async () => '/usr/bin/claude',
  gh: async () => 'ok',
  commandsInstalled: () => true,
};

suite('folder init beads (bw-yqgh)', function () {
  this.timeout(240000);
  let base = '';
  let env: NodeJS.ProcessEnv;

  suiteSetup(function () {
    if (!bdAvailable()) {
      console.log('SKIPPED: bd is not installed, so folder init cannot run');
      this.skip();
    }
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-yqgh-'));
    const userHome = path.join(base, 'userhome');
    fs.mkdirSync(userHome);
    const gitconfig = path.join(base, 'gitconfig');
    fs.writeFileSync(gitconfig, '[user]\n\tname = Test\n\temail = test@example.invalid\n');
    env = { ...process.env, HOME: userHome, USERPROFILE: userHome, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1', BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };
    delete env.BEADS_DIR;
  });

  suiteTeardown(() => {
    if (base) {
      try {
        fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // a lingering Dolt handle on Windows; the OS reaps the temp folder
      }
    }
  });

  interface Run {
    repo: string;
    home: string;
    head: string;
    git: (...args: string[]) => string;
    storeDir: string;
    /** What the cockpit's snapshot read through the backend at the moment the save reported the choice (the extension refreshes there). */
    snapshotAtChosen: Array<{ id: string }> | undefined;
    result: Awaited<ReturnType<typeof saveChoice>>;
  }

  /** One approved Save in a fresh git folder (one commit, no store) with the real `bd init`. */
  async function save(name: string, mode: 'stealthOff' | 'stealthOn', storeLocation: 'checkout' | 'home'): Promise<Run> {
    const repo = path.join(base, name, 'repo');
    const home = path.join(base, name, 'bwhome');
    fs.mkdirSync(repo, { recursive: true });
    const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env }).trim();
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'first');
    const head = git('rev-parse', 'HEAD');
    const storeDir = storeLocation === 'home' ? outsideBeadsDir(home, repo) : path.join(repo, '.beads');
    const storeEnv = async (): Promise<Record<string, string>> => ({ BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false', ...(storeLocation === 'home' ? { BEADS_DIR: storeDir } : {}) });
    let snapshotAtChosen: Run['snapshotAtChosen'];
    let reading: Promise<void> = Promise.resolve();
    const deps: SetupDeps = {
      home,
      repoRoot: repo,
      env,
      checks: present,
      originUrl: () => undefined,
      onChosen: () => {
        reading = new BdBackend(repo, execBd, storeEnv).list().then((l) => void (snapshotAtChosen = l));
      },
    };
    const message = { type: 'choose', mode, storeLocation, idPrefix: 'zz' };
    const plan = await saveChoice(deps, message);
    assert.strictEqual(plan.kind, 'plan', 'without approval nothing is changed');
    assert.ok(plan.kind === 'plan' && plan.changes.some((c) => c.id === 'noStore'), 'the plan lists creating the store');
    assert.ok(!fs.existsSync(storeDir), 'the store does not exist before the user approves');
    const result = await saveChoice(deps, { ...message, approve: plan.kind === 'plan' ? plan.changes.map((c) => c.id) : [] });
    await reading;
    return { repo, home, head, git, storeDir, snapshotAtChosen, result };
  }

  /** The common promises of the one local store, in either mode. */
  async function assertOneLocalStore(r: Run, storeLocation: 'checkout' | 'home'): Promise<void> {
    assert.strictEqual(r.result.kind, 'saved', JSON.stringify(r.result));
    assert.ok(fs.existsSync(path.join(r.storeDir, 'metadata.json')), 'the store exists');
    assert.strictEqual(r.git('rev-parse', 'HEAD'), r.head, 'no commit was added');
    assert.strictEqual(r.git('ls-files'), 'README.md', 'nothing of the store is tracked');
    assert.strictEqual(r.git('status', '--porcelain'), '', 'git status shows nothing');
    assert.strictEqual(storeLocation === 'home' ? fs.existsSync(path.join(r.repo, '.beads', 'metadata.json')) : false, false, 'no store in the checkout when it lives in the home folder');
    const backend = new BdBackend(r.repo, execBd, async () => ({ BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false', ...(storeLocation === 'home' ? { BEADS_DIR: r.storeDir } : {}) }));
    const created = await backend.create({ title: 'first', issueType: 'task', priority: 2 });
    assert.ok(created.id.startsWith('zz-'), `the store uses the chosen prefix, got ${created.id}`);
  }

  test('Stealth off: an approved Save creates the store with the chosen prefix and no commit or tracked file (Shared is gone, bw-egej.7)', async () => {
    const r = await save('off', 'stealthOff', 'checkout');
    await assertOneLocalStore(r, 'checkout');
  });

  test('Stealth on: the store exists with the chosen prefix and no commit or tracked file was added', async () => {
    const r = await save('on', 'stealthOn', 'home');
    await assertOneLocalStore(r, 'home');
  });

  test('the snapshot reports an empty store right after init, with no window reload', async () => {
    const r = await save('snap', 'stealthOff', 'checkout');
    assert.deepStrictEqual(r.snapshotAtChosen, [], 'the read the cockpit refreshes with at that moment finds the new store, empty');
  });
});
