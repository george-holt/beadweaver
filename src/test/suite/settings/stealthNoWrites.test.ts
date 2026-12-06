import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type * as vscode from 'vscode';
import { enableExport, readExportConfig } from '../../../backend/snapshotFile';
import { configuredRepositoryPath, recordMode } from '../../../backend/stealth';
import { dispatchCommandName, installCommandsOffered } from '../../../dispatch/stealthCommands';
import { readPreferences, toggledRankSetting, withProjectRankMode } from '../../../dispatch/preferences';
import { projectName, projectSettingsPath, readProjectSettings, writeProjectValue } from '../../../settings/projectSettings';
import { selectRepository } from '../../../views/selectRepository';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

interface Fixture {
  home: string;
  repo: string;
  other: string;
}

/** A temp git repo (one commit) with a sibling project that holds a `.beads`, and a temp home for ~/.beadweaver. */
function fixture(mode: 'stealthOn' | 'stealthOff'): Fixture {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-stealth-nowrites-'));
  const repo = path.join(base, 'team-repo');
  const other = path.join(base, 'elsewhere');
  fs.mkdirSync(path.join(other, '.beads'), { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n');
  fs.mkdirSync(path.join(repo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const home = path.join(base, 'home');
  recordMode(home, repo, mode, 'checkout');
  return { home, repo, other };
}

/** Every file and directory under `dir` with its bytes. The unit tier may not start git, so "git status --porcelain is empty" is checked as "the working tree is byte-identical". */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        out[`${path.relative(dir, p)}/`] = '';
        walk(p);
      } else {
        out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
      }
    }
  };
  walk(dir);
  return out;
}

/** The fake window and workspace Select Repository talks to; `updates` records every workspace-setting write. */
function host(repo: string, other: string): { window: typeof vscode.window; workspace: typeof vscode.workspace; updates: string[] } {
  const updates: string[] = [];
  const window = {
    showOpenDialog: async () => [{ fsPath: other }],
    showWarningMessage: async () => undefined,
  } as unknown as typeof vscode.window;
  const workspace = {
    workspaceFolders: [{ uri: { fsPath: repo, scheme: 'file', path: repo } }],
    getConfiguration: () => ({ update: async (key: string) => void updates.push(key) }),
  } as unknown as typeof vscode.workspace;
  return { window, workspace, updates };
}

suite('stealth no writes (bw-dfsv.3)', () => {
  test('stealth no writes: Select Repository, a rank-mode change and enabling snapshot reads leave git status empty and create no .vscode/ or .claude/', async () => {
    const f = fixture('stealthOn');
    const name = projectName(f.repo);
    const before = snapshot(f.repo);
    // Select Repository
    const h = host(f.repo, f.other);
    let rebound = 0;
    const saved = await selectRepository(h.window, h.workspace, { home: f.home, onSaved: () => void rebound++ });
    assert.strictEqual(saved, path.join(f.other, '.beads'));
    assert.deepStrictEqual(h.updates, [], 'no workspace setting is written');
    assert.strictEqual(rebound, 1);
    assert.strictEqual(readProjectSettings(f.home, name).repositoryPath, path.join(f.other, '.beads'));
    // a rank-mode change (the toggle's Stealth branch: read through the project file, write to it)
    assert.strictEqual(readPreferences(withProjectRankMode(() => undefined, readProjectSettings(f.home, name).rankMode)).rankMode, 'epic');
    writeProjectValue(f.home, name, 'rankMode', toggledRankSetting(withProjectRankMode(() => undefined, undefined)));
    const after = readProjectSettings(f.home, name);
    assert.strictEqual(after.rankMode, 'priorityFirst');
    assert.strictEqual(readPreferences(withProjectRankMode(() => 'epicFirst', after.rankMode)).rankMode, 'priority', 'the project file wins over a workspace setting');
    // enabling snapshot reads: bd runs against the store (BEADS_DIR for the outside store); the extension itself writes nothing
    const store = path.join(f.home, 'stores', projectName(f.repo), '.beads');
    const calls: string[][] = [];
    const run = (async (args: string[]) => {
      calls.push(args);
      return { stdout: '', stderr: '' };
    }) as unknown as Parameters<typeof enableExport>[0];
    await enableExport(run, f.repo, async () => ({ BEADS_DIR: store }));
    assert.deepStrictEqual(calls.map((c) => c.slice(0, 2)), [['config', 'set'], ['config', 'set']]);
    const cfg = await readExportConfig(run, f.repo, undefined, store);
    assert.strictEqual(path.dirname(cfg.file), store, 'the snapshot is read from the outside store, not the checkout');
    // the launch command, and the sum of it all
    assert.strictEqual(dispatchCommandName(f.home, f.repo), 'beadweaver-kit:bw-dispatch-stealth');
    assert.deepStrictEqual(snapshot(f.repo), before, 'the working tree is unchanged (git status --porcelain stays empty)');
    assert.ok(!fs.existsSync(path.join(f.repo, '.vscode')), 'no .vscode/');
    assert.ok(!fs.existsSync(path.join(f.repo, '.claude')), 'no .claude/');
    assert.ok(fs.existsSync(projectSettingsPath(f.home, projectName(f.repo))), 'the choices live under the home folder');
  });

  test('stealth no writes: the repository path in the project file is what the extension reads, over a workspace setting', () => {
    const f = fixture('stealthOn');
    writeProjectValue(f.home, projectName(f.repo), 'repositoryPath', path.join(f.other, '.beads'));
    assert.strictEqual(configuredRepositoryPath(f.home, f.repo, '../old/.beads'), path.join(f.other, '.beads'));
    const g = fixture('stealthOn');
    assert.strictEqual(configuredRepositoryPath(g.home, g.repo, '../old/.beads'), '../old/.beads', 'nothing recorded: the setting is used');
  });
});

suite('bw-dispatch via plugin (bw-dfsv.3)', () => {
  test('bw-dispatch via plugin: Stealth names the plugin-delivered command and does not offer Install Commands', () => {
    const f = fixture('stealthOn');
    assert.strictEqual(dispatchCommandName(f.home, f.repo), 'beadweaver-kit:bw-dispatch-stealth');
    assert.strictEqual(installCommandsOffered(f.home, f.repo), false);
  });

  test('bw-dispatch via plugin: the command is in the built plugin, under the manifest name the launch uses', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')) as { name: string };
    const f = fixture('stealthOn');
    assert.strictEqual(dispatchCommandName(f.home, f.repo), `${manifest.name}:bw-dispatch-stealth`);
    assert.ok(fs.existsSync(path.join(ROOT, 'plugin', 'commands', 'bw-dispatch-stealth.md')));
    assert.strictEqual(
      fs.readFileSync(path.join(ROOT, 'plugin', 'commands', 'bw-dispatch.md'), 'utf8'),
      fs.readFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), 'utf8'),
    );
  });
});

suite('shared mode unchanged (bw-dfsv.3)', () => {
  test('shared mode unchanged: the repository path still saves to workspace settings and the launch command is bw-dispatch', async () => {
    const f = fixture('stealthOff');
    const h = host(f.repo, f.other);
    let rebound = 0;
    await selectRepository(h.window, h.workspace, { home: f.home, onSaved: () => void rebound++ });
    assert.deepStrictEqual(h.updates, ['repository.path']);
    assert.strictEqual(rebound, 0);
    assert.strictEqual(readProjectSettings(f.home, projectName(f.repo)).repositoryPath, undefined);
    assert.strictEqual(configuredRepositoryPath(f.home, f.repo, '../x/.beads'), '../x/.beads');
    // bw-aqmr: Shared launches the plugin's copy too, and Install Commands has nothing left to write into the repo.
    assert.strictEqual(dispatchCommandName(f.home, f.repo), 'beadweaver-kit:bw-dispatch');
    assert.strictEqual(installCommandsOffered(f.home, f.repo), false);
  });

  test('shared mode unchanged: a repo with no recorded mode reads as Shared too', () => {
    const f = fixture('stealthOff');
    const unset = path.join(path.dirname(f.repo), 'unset-repo');
    assert.strictEqual(installCommandsOffered(f.home, unset), false);
    assert.strictEqual(dispatchCommandName(f.home, unset), 'beadweaver-kit:bw-dispatch');
  });

  test('bw-aqmr: Shared launches the plugin command, which exists in the built plugin under the manifest name', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')) as { name: string };
    const f = fixture('stealthOff');
    assert.strictEqual(dispatchCommandName(f.home, f.repo), `${manifest.name}:bw-dispatch`);
    assert.ok(fs.existsSync(path.join(ROOT, 'plugin', 'commands', 'bw-dispatch.md')));
  });
});
