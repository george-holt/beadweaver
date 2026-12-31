import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { claudeConfigDir, useConfinedConfigDir } from '../../../dispatch/claudeConfigDir';
import { nodeSessionFiles } from '../../../dispatch/claudeSessionFiles';
import { carryTrust, isFolderTrusted, trustFolder } from '../../../dispatch/folderTrust';
import { SessionRegistry, TerminalWindow } from '../../../dispatch/sessions';
import { projectDirs, transcriptPath } from '../../../dispatch/sessionTranscript';
import { confinedConfigDir, confinePlan, gitRootOf, privateGit, readLaunchError, WindowsBoundary } from '../../../dispatch/windowsBoundary';

const temps: string[] = [];
function temp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-winb-'));
  temps.push(dir);
  return dir;
}

function put(file: string, text = ''): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

/** A main checkout with an embedded store and one linked worktree, as git lays them out. */
function repo() {
  const root = temp();
  const main = path.join(root, 'main');
  const worktree = path.join(main, '.beads', 'worktrees', 'bw-a');
  const admin = path.join(main, '.git', 'worktrees', 'bw-a');
  put(path.join(worktree, '.git'), `gitdir: ${admin.replace(/\\/g, '/')}\n`);
  put(path.join(admin, 'commondir'), '../..\n');
  put(path.join(admin, 'gitdir'), '');
  put(path.join(main, '.beads', 'metadata.json'), '{"dolt_mode":"embedded"}');
  return { root, main, worktree, admin, beadsDir: path.join(main, '.beads'), home: path.join(root, 'bw-home') };
}

const opening = (r: ReturnType<typeof repo>) => ({
  beadId: 'bw-a',
  worktree: r.worktree,
  beadsDir: r.beadsDir,
  scratch: path.join(r.home, 'sandbox', 'tmp', 'bw-a'),
  configDir: confinedConfigDir(r.home),
  npmCache: path.join(r.home, 'sandbox', 'npm-cache'),
  gitRoot: path.join(r.home, 'sandbox', 'git', 'k'),
});

suite('the Windows boundary (bw-dhns.6)', () => {
  teardown(() => {
    useConfinedConfigDir(undefined);
    for (const dir of temps.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a session may write its worktree, its own folders and what a commit writes; the rest of the repo stays closed', () => {
    const r = repo();
    const { write, lines } = confinePlan(opening(r));
    const git = path.join(r.main, '.git');
    for (const open of [r.worktree, r.admin, path.join(git, 'objects'), path.join(git, 'refs', 'heads', 'bead'), path.join(git, 'beadweaver', 'state'), path.join(r.beadsDir, 'embeddeddolt')]) {
      assert.ok(write.includes(path.resolve(open)), open);
      assert.ok(fs.existsSync(open), `${open} is made, since the launcher opens only folders that are there`);
    }
    for (const closed of [r.main, git, path.join(git, 'hooks'), path.join(git, 'beadweaver'), path.join(git, 'refs', 'heads'), r.beadsDir, r.home, path.join(r.home, 'sandbox')]) {
      assert.ok(!write.includes(path.resolve(closed)), closed);
    }
    // bw-dtnt: single files in folders that stay closed, made before the launch.
    for (const file of [path.join(r.beadsDir, 'bw-events', 'bw-a.jsonl'), `${r.beadsDir}.gate.lock`, path.join(r.beadsDir, 'embeddeddolt.gate.lock')]) {
      assert.ok(write.includes(path.resolve(file)) && fs.statSync(file).isFile(), file);
    }
    assert.ok(!write.includes(path.resolve(r.beadsDir, 'bw-events')), "no other bead's event log");
    const after = (flag: string) => lines.filter((_, i) => lines[i - 1] === flag);
    assert.deepStrictEqual(after('--protect'), [path.join(r.worktree, '.git'), path.join(r.admin, 'commondir'), path.join(r.admin, 'gitdir')].map((p) => path.resolve(p)));
    const env = Object.fromEntries(after('--env').map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]));
    assert.strictEqual(env.CLAUDE_CONFIG_DIR, confinedConfigDir(r.home));
    assert.ok([env.TEMP, env.npm_config_cache, env.CLAUDE_CONFIG_DIR].every((p) => write.includes(path.resolve(p))), 'every redirected folder is one it may write');
  });

  test('a folder that is not a linked worktree gets no plan: the main checkout is never opened', () => {
    const r = repo();
    put(path.join(r.root, 'plain', '.git'), 'gitdir: ../somewhere/else\n');
    assert.throws(() => confinePlan({ ...opening(r), worktree: path.join(r.root, 'plain') }), /not a linked git worktree/);
  });

  test("git's root is found from git.exe, and the private copy is made once per installed version", async () => {
    const installed = path.join(temp(), 'Git');
    put(path.join(installed, 'usr', 'bin', 'bash.exe'), 'bash');
    put(path.join(installed, 'mingw64', 'bin', 'git.exe'), 'git');
    put(path.join(installed, 'usr', 'share', 'big.txt'), 'not needed');
    assert.strictEqual(gitRootOf(path.join(installed, 'mingw64', 'bin', 'git.exe')), installed);
    const into = temp();
    const copy = await privateGit(installed, into);
    assert.ok(fs.existsSync(path.join(copy, 'usr', 'bin', 'bash.exe')) && !fs.existsSync(path.join(copy, 'usr', 'share')));
    assert.strictEqual(await privateGit(installed, into), copy);
    assert.deepStrictEqual(fs.readdirSync(into), [path.basename(copy)]);
  });

  const bounded = async (shell = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe') => {
    const r = repo();
    const runs: string[][] = [];
    const launcher = put(path.join(r.home, 'bin', 'confine.exe'));
    const boundary = new WindowsBoundary(() => ({ beadsDir: r.beadsDir, beadweaverHome: r.home, hiddenPaths: [], writeGate: '' }), {
      platform: 'win32',
      prepare: async () => ({ launcher, gitRoot: path.join(r.home, 'sandbox', 'git', 'k'), claude: 'C:\\n\\claude.exe' }),
      shell: () => shell,
      run: (_launcher, args) => runs.push(args),
    });
    return { r, runs, launcher, boundary };
  };
  const start = 'claude --permission-mode auto --session-id s "/bw-dispatch bw-a"';

  test('a new session is typed as the launcher around claude.exe, with its plan beside the launcher', async () => {
    const { r, launcher, boundary } = await bounded();
    assert.strictEqual(boundary.command('bw-a', start, r.worktree, false), start, 'nothing is wrapped before the launcher is ready');
    assert.strictEqual(await boundary.unavailable(), undefined);
    const plan = path.join(r.home, 'bin', 'plans', 'bw-a.txt');
    assert.strictEqual(boundary.command('bw-a', start, r.worktree, false), `& "${launcher}" --plan "${plan}" -- "C:\\n\\claude.exe" --permission-mode auto --session-id s "/bw-dispatch bw-a"`);
    assert.match(fs.readFileSync(plan, 'utf8'), /^--write\n/);
  });

  test('cmd and Git Bash get a line of their own shape', async () => {
    // The launcher path is the host's own (a temp folder), so compare with it and not with a Windows-only shape:
    // cmd gets it as it is, Git Bash with forward slashes (bw-ylpcq: this ran red on Linux and macOS).
    for (const [shell, asTyped] of [['C:\\Windows\\cmd.exe', (p: string) => p], ['C:\\Git\\bin\\bash.exe', (p: string) => p.replace(/\\/g, '/')]] as const) {
      const { r, launcher, boundary } = await bounded(shell);
      await boundary.unavailable();
      const line = boundary.command('bw-a', start, r.worktree, false);
      assert.ok(line.startsWith(`"${asTyped(launcher)}" --plan "`), line);
    }
  });

  test('a resume is bounded only for a bead that started bounded, and never unbounded for one that did', async () => {
    const { r, boundary } = await bounded();
    const resume = 'claude --resume s "go"';
    assert.match(boundary.command('bw-a', resume, r.worktree, true), /^echo "Beadweaver started no session: /, 'recorded windows, launcher not ready: nothing runs');
    await boundary.unavailable();
    assert.strictEqual(boundary.command('bw-a', resume, r.worktree, false), resume, "its transcript is in the user's own config folder");
    assert.match(boundary.command('bw-a', resume, r.worktree, true), /--plan /);
    assert.strictEqual(boundary.command('bw-a', 'my-agent bw-a', r.worktree, false), 'my-agent bw-a');
  });

  test('switched off, a new session is not wrapped, and a resume keeps what its bead started with', async () => {
    const r = repo();
    const boundary = new WindowsBoundary(() => ({ beadsDir: r.beadsDir, beadweaverHome: r.home, hiddenPaths: [], writeGate: '', off: true }), {
      platform: 'win32',
      prepare: async () => ({ launcher: put(path.join(r.home, 'bin', 'confine.exe')), gitRoot: path.join(r.home, 'sandbox', 'git', 'k'), claude: 'C:\\n\\claude.exe' }),
      shell: () => 'pwsh.exe',
    });
    await boundary.unavailable();
    assert.strictEqual(boundary.command('bw-a', start, r.worktree, false), start);
    assert.strictEqual(boundary.command('bw-a', start, r.worktree, true), start, 'recorded windows by an earlier session');
    assert.match(boundary.command('bw-a', 'claude --resume s "go"', r.worktree, true), /--plan /, 'its transcript is in the confined config folder');
  });

  test("bw-nxmg: why a launch started nothing is read back for its bead, and a new launch drops the last one's", async () => {
    const { r, boundary } = await bounded();
    assert.strictEqual(await readLaunchError(r.home, 'bw-a'), undefined);
    boundary.command('bw-a', 'claude --resume s "go"', r.worktree, true);
    assert.match(String(await readLaunchError(r.home, 'bw-a')), /launcher is not ready/, 'nothing was typed but an echo');
    await boundary.unavailable();
    put(path.join(r.home, 'bin', 'plans', 'bw-a.txt.error'), 'cannot open X\n');
    assert.strictEqual(await readLaunchError(r.home, 'bw-a'), 'cannot open X', "what the launcher wrote beside the plan");
    boundary.command('bw-a', start, r.worktree, false);
    assert.strictEqual(await readLaunchError(r.home, 'bw-a'), undefined);
  });

  test('an ended session closes its folders, and the shared ones only when no confined session is left', async () => {
    const { r, runs, boundary } = await bounded();
    const other = repo();
    put(path.join(other.worktree, '.git'), `gitdir: ${path.join(r.main, '.git', 'worktrees', 'bw-b')}\n`);
    await boundary.unavailable();
    boundary.command('bw-a', start, r.worktree, false);
    boundary.command('bw-b', start, other.worktree, false);
    const objects = path.resolve(r.main, '.git', 'objects');
    boundary.closed('bw-a');
    assert.ok(runs[0].includes(path.resolve(r.worktree)) && !runs[0].includes(objects), runs[0].join());
    boundary.closed('bw-b');
    assert.ok(runs[1].includes(objects), runs[1].join());
    assert.ok(!runs.flat().includes(confinedConfigDir(r.home)), "Beadweaver's own folders stay open");
    boundary.closed('bw-b');
    assert.strictEqual(runs.length, 2);
  });

  test("the confined sessions' transcripts and session files are read beside the user's own", () => {
    const confined = temp();
    useConfinedConfigDir(confined);
    const [own, theirs] = projectDirs(claudeConfigDir(), 'C:/w/bw-a');
    const inConfined = put(path.join(theirs, 's1.jsonl'));
    assert.strictEqual(transcriptPath(claudeConfigDir(), 'C:/w/bw-a', 's1'), inConfined);
    assert.strictEqual(transcriptPath(claudeConfigDir(), 'C:/w/bw-a', 'absent'), path.join(own, 'absent.jsonl'));
    put(path.join(confined, 'sessions', '7.json'), '{}');
    assert.deepStrictEqual(nodeSessionFiles(path.join(temp(), 'none'), path.join(confined, 'sessions')).read(), [{ name: '7.json', text: '{}' }]);
  });

  test("a folder the user trusts is trusted for confined sessions, one the user does not trust is not", () => {
    const from = path.join(temp(), '.claude.json');
    const to = path.join(temp(), '.claude.json');
    trustFolder('C:/repo', from);
    carryTrust('C:/repo/w', from, to);
    carryTrust('C:/other', from, to);
    assert.deepStrictEqual([isFolderTrusted('C:/repo/w', to), isFolderTrusted('C:/other', to)], [true, false]);
  });

  test('the registry types the bounded line into the terminal it opens', () => {
    const sent: string[] = [];
    const window: TerminalWindow = {
      terminals: [],
      create: ({ name }) => ({ name, show: () => {}, hide: () => {}, sendText: (t) => sent.push(t), dispose: () => {} }),
      onDidClose: () => ({ dispose: () => {} }),
      onDidEndCommand: () => ({ dispose: () => {} }),
    };
    new SessionRegistry(window, () => 'C:/repo', undefined, undefined, (id, command, cwd) => `[${id} ${cwd}] ${command}`).open('bw-a', 'claude x', 'C:/w');
    assert.deepStrictEqual(sent, ['[bw-a C:/w] claude x']);
  });
});
