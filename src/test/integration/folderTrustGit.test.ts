import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';
import { carryTrust, ensureFolderTrusted, isFolderTrusted, trustFolder, trustRoot } from '../../dispatch/folderTrust';
import { confinedConfigDir, WindowsBoundary } from '../../dispatch/windowsBoundary';

/**
 * bw-rjhq: Claude Code keys a worktree's trust on the main checkout's root. Here against the worktree git itself lays
 * out for a bead (`gitBeadWorkspaces`), not a hand-made `.git` file, and through the launch line of a confined session.
 */
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const fwd = (p: string) => p.replace(/\\/g, '/');
const same = (a: string, b: string) => fs.realpathSync.native(a).toLowerCase() === fs.realpathSync.native(b).toLowerCase();

function trustedKeys(file: string): string[] {
  const state = JSON.parse(fs.readFileSync(file, 'utf8')) as { projects?: Record<string, { hasTrustDialogAccepted?: boolean }> };
  return Object.entries(state.projects ?? {})
    .filter(([, v]) => v.hasTrustDialogAccepted === true)
    .map(([k]) => k);
}

suite("folder trust in a real bead worktree (bw-rjhq)", function () {
  this.timeout(60000);
  let root: string;
  let main: string;
  let worktree: string;

  setup(async () => {
    // The real path: macOS's temp folder is a link (/var -> /private/var), and git records a worktree's main checkout
    // by its real path, so a key written under the link's spelling is not the key the worktree resolves to (bw-co8ie).
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-trustgit-')));
    main = path.join(root, 'main');
    fs.mkdirSync(main);
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'config', 'user.email', 't@example.com');
    git(main, 'config', 'user.name', 't');
    fs.writeFileSync(path.join(main, 'a.txt'), 'a');
    git(main, 'add', '.');
    git(main, 'commit', '-qm', 'init');
    worktree = (await gitBeadWorkspaces(main).ensure('bw-a')).path;
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  test("the worktree git made for a bead resolves to the main checkout, the folder git itself names", () => {
    const found = trustRoot(worktree);
    assert.strictEqual(found.repo, true);
    assert.ok(same(found.path, main), `${found.path} is ${main}`);
    const commonDir = git(worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir');
    assert.ok(same(found.path, path.dirname(commonDir)), `git says ${commonDir}`);
    assert.ok(same(trustRoot(main).path, main), 'and the main checkout is its own root');
  });

  test('a confined launch in a repo the user trusts records the main checkout as trusted in the confined config (AC1)', async () => {
    const home = path.join(root, 'bw-home');
    const own = path.join(root, 'own', '.claude.json');
    fs.mkdirSync(path.dirname(own));
    // As Claude Code writes it when the user accepts its dialog in the main checkout.
    fs.writeFileSync(own, JSON.stringify({ projects: { [fwd(main)]: { hasTrustDialogAccepted: true } } }));
    const launcher = path.join(home, 'bin', 'confine.exe');
    fs.mkdirSync(path.dirname(launcher), { recursive: true });
    fs.writeFileSync(launcher, '');
    const boundary = new WindowsBoundary(() => ({ beadsDir: path.join(main, '.beads'), beadweaverHome: home, hiddenPaths: [], writeGate: '' }), {
      platform: 'win32',
      prepare: async () => ({ launcher, gitRoot: path.join(home, 'sandbox', 'git', 'k'), claude: 'C:\\n\\claude.exe' }),
      shell: () => 'pwsh.exe',
      carryTrust: (cwd, configDir) => carryTrust(cwd, own, path.join(configDir, '.claude.json')),
    });
    assert.strictEqual(await boundary.unavailable(), undefined);
    assert.match(boundary.command('bw-a', 'claude --session-id s "/bw-dispatch bw-a"', worktree, false), /--plan /);

    const confined = path.join(confinedConfigDir(home), '.claude.json');
    const keys = trustedKeys(confined);
    assert.ok(keys.some((k) => k === fwd(trustRoot(worktree).path)), `the main checkout's root in ${JSON.stringify(keys)}`);
    assert.ok(keys.every((k) => same(k, main)), `nothing but the main checkout: ${JSON.stringify(keys)}`);
    if (/^[A-Za-z]:/.test(main)) {
      assert.deepStrictEqual(keys.map((k) => k[0]).sort(), [main[0].toLowerCase(), main[0].toUpperCase()].sort(), 'both spellings of the drive letter');
    }
    assert.ok(isFolderTrusted(worktree, confined));
  });

  test('a repo the user has not trusted is not trusted for confined sessions, whatever is trusted above it', () => {
    const own = path.join(root, 'own.claude.json');
    const confined = path.join(root, 'confined.claude.json');
    trustFolder(root, own);
    carryTrust(worktree, own, confined);
    assert.strictEqual(fs.existsSync(confined), false);
  });

  test("the launch check asks about the main checkout and records it, so Claude Code's own dialog has nothing left to ask", async () => {
    const file = path.join(root, 'own.claude.json');
    const asked: string[] = [];
    const result = await ensureFolderTrusted(worktree, file, async (dir) => {
      asked.push(dir);
      return 'trust';
    });
    assert.deepStrictEqual(result, { ok: true });
    assert.ok(asked.length === 1 && same(asked[0], main), JSON.stringify(asked));
    assert.ok(trustedKeys(file).every((k) => same(k, main)));
    assert.deepStrictEqual(await ensureFolderTrusted(worktree, file, async () => assert.fail('asked twice')), { ok: true });
  });
});
