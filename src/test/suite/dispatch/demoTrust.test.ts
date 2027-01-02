import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { claudeJsonPath, ensureFolderTrusted } from '../../../dispatch/folderTrust';

// The demo runs' shared trust helper (bw-vefb): a demo workspace is a new temp folder on every run, so without an entry in
// the run's own Claude config a sling stops at the "does not trust this folder" dialog, which nothing in a demo answers.
const { trustDemoFolder } = require(path.resolve(__dirname, '../../../../scripts/demo-workspace.js')) as {
  trustDemoFolder(claudeConfigDir: string, folder: string): void;
};

/** A demo workspace's shape as `ensureFolderTrusted` reads it: a main checkout and one bead worktree. */
function demoRepo(root: string): { demo: string; worktree: string } {
  const demo = path.join(root, 'bw-demo');
  const admin = path.join(demo, '.git', 'worktrees', 'demo-a');
  const worktree = path.join(demo, '.beads', 'worktrees', 'demo-a');
  fs.mkdirSync(admin, { recursive: true });
  fs.mkdirSync(worktree, { recursive: true });
  fs.writeFileSync(path.join(admin, 'commondir'), '../..\n');
  fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${admin}\n`);
  return { demo, worktree };
}

const neverAsked = async () => assert.fail('the trust dialog was raised');

suite('demo runs pre-trust their workspace (bw-vefb)', () => {
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-trust-'));
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('the demo folder and its bead worktrees are trusted without asking, and the real .claude.json is never touched', async () => {
    const { demo, worktree } = demoRepo(root);
    const home = path.join(root, 'home');
    const real = path.join(home, '.claude.json');
    fs.mkdirSync(home);
    fs.writeFileSync(real, '{"projects":{}}');
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    process.env.HOME = home;
    process.env.USERPROFILE = home;

    // Every file the helper and the launcher's check open, write or rename onto.
    const nodeFs = require('fs') as Record<string, (...args: unknown[]) => unknown>;
    const spied = ['readFileSync', 'writeFileSync', 'renameSync', 'copyFileSync', 'openSync'];
    const originals = spied.map((name) => [name, nodeFs[name]] as const);
    const touched: string[] = [];
    for (const [name, original] of originals) {
      nodeFs[name] = (...args: unknown[]) => {
        touched.push(...args.slice(0, name === 'renameSync' || name === 'copyFileSync' ? 2 : 1).map((a) => path.resolve(String(a))));
        return original(...args);
      };
    }
    try {
      const claudeConfig = path.join(root, 'claude-config');
      trustDemoFolder(claudeConfig, demo);
      const file = claudeJsonPath({ CLAUDE_CONFIG_DIR: claudeConfig });
      assert.deepStrictEqual(await ensureFolderTrusted(worktree, file, neverAsked), { ok: true });
      assert.deepStrictEqual(await ensureFolderTrusted(demo, file, neverAsked), { ok: true });
      assert.ok(touched.includes(path.resolve(file)), 'the spy sees the run\'s own config file');
      assert.deepStrictEqual(touched.filter((p) => p.startsWith(home)), []);
    } finally {
      for (const [name, original] of originals) nodeFs[name] = original;
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    assert.strictEqual(fs.readFileSync(real, 'utf8'), '{"projects":{}}');
  });

  test('what the run\'s config already holds is kept', () => {
    const { demo } = demoRepo(root);
    const file = path.join(root, '.claude.json');
    fs.writeFileSync(file, JSON.stringify({ hasCompletedOnboarding: true, projects: { 'C:/other': { hasTrustDialogAccepted: true } } }));
    trustDemoFolder(root, demo);
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(state.hasCompletedOnboarding, true);
    assert.strictEqual(state.projects['C:/other'].hasTrustDialogAccepted, true);
    assert.strictEqual(state.projects[demo.replace(/\\/g, '/')].hasTrustDialogAccepted, true);
  });

  test('a config directory outside the temp folder is refused, so the user\'s own is never written', () => {
    const outside = path.join(path.parse(os.tmpdir()).root, 'Users', 'someone', '.claude');
    for (const dir of ['', os.tmpdir(), outside]) {
      assert.throws(() => trustDemoFolder(dir, root), /temp/, dir);
    }
  });
});
