import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { activateOrDisabled, DISABLE_CONFIRMATION } from '../../../settings/disabledGate';
import { isProjectDisabled, projectName, projectSettingsPath, readProjectSettings, writeProjectDisabled, writeProjectMode } from '../../../settings/projectSettings';

/** Every file under `dir` with its bytes, so "the repo is unchanged" is a comparison. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        out[path.relative(dir, p) + '/'] = '';
        walk(p);
      } else {
        out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
      }
    }
  };
  walk(dir);
  return out;
}

function fixture(): { home: string; repo: string; other: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-disable-'));
  const make = (name: string): string => {
    const repo = path.join(base, name);
    fs.mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git', 'config'), '[core]\n\tbare = false\n');
    fs.writeFileSync(path.join(repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n');
    fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n');
    return repo;
  };
  return { home: path.join(base, 'home'), repo: make('team-repo'), other: make('other-repo') };
}

suite('disable Beadweaver in one project (bw-aztk)', () => {
  test('AC1: switching one project off leaves another project enabled', () => {
    const f = fixture();
    writeProjectDisabled(f.home, projectName(f.repo), true);
    assert.strictEqual(isProjectDisabled(f.home, f.repo), true);
    assert.strictEqual(isProjectDisabled(f.home, f.other), false);
  });

  test('AC2: disabling and re-enabling write only under the Beadweaver home, nothing in the repo, .git/config or hooks', () => {
    const f = fixture();
    const before = snapshot(f.repo);
    writeProjectDisabled(f.home, projectName(f.repo), true);
    assert.deepStrictEqual(snapshot(f.repo), before);
    assert.ok(fs.existsSync(projectSettingsPath(f.home, projectName(f.repo))), 'the choice is recorded in the home');
    writeProjectDisabled(f.home, projectName(f.repo), false);
    assert.deepStrictEqual(snapshot(f.repo), before);
  });

  test('AC3: a disabled project never runs the enabled activation (reconciler, queue, polls, setup page, kit install start only there)', () => {
    const f = fixture();
    writeProjectDisabled(f.home, projectName(f.repo), true);
    let enabledRan = 0;
    let disabledRan = 0;
    activateOrDisabled({ home: f.home, workspace: f.repo }, () => (enabledRan += 1), () => (disabledRan += 1));
    assert.deepStrictEqual({ enabledRan, disabledRan }, { enabledRan: 0, disabledRan: 1 });
    activateOrDisabled({ home: f.home, workspace: f.other }, () => (enabledRan += 1), () => (disabledRan += 1));
    assert.deepStrictEqual({ enabledRan, disabledRan }, { enabledRan: 1, disabledRan: 1 });
    activateOrDisabled({ home: f.home, workspace: undefined }, () => (enabledRan += 1), () => (disabledRan += 1));
    assert.strictEqual(enabledRan, 2, 'no folder open: nothing is disabled');
  });

  test('AC3: the extension starts its background work only from activateEnabled, the one thing the gate guards', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', '..', 'src', 'extension.ts'), 'utf8');
    const activate = src.slice(src.indexOf('export function activate('), src.indexOf('function activateEnabled('));
    assert.doesNotMatch(activate, /setInterval|createFileSystemWatcher|ensureReady/, 'activate itself starts nothing');
    assert.match(activate, /activateOrDisabled\(/);
  });

  test('AC4: re-enabling restores the recorded mode and every other choice; no bead store is touched', () => {
    const f = fixture();
    const name = projectName(f.repo);
    writeProjectMode(f.home, name, 'stealthOn', 'home');
    const store = path.join(f.home, 'stores', name, '.beads');
    fs.mkdirSync(store, { recursive: true });
    fs.writeFileSync(path.join(store, 'issues.jsonl'), '{"id":"bw-aaaa"}\n');
    const storeBefore = snapshot(store);
    const recorded = readProjectSettings(f.home, name);
    writeProjectDisabled(f.home, name, true);
    const off = readProjectSettings(f.home, name);
    assert.strictEqual(off.mode, 'stealthOn', 'the mode is kept while off');
    assert.strictEqual(off.disabled, true);
    writeProjectDisabled(f.home, name, false);
    const back = readProjectSettings(f.home, name);
    assert.deepStrictEqual(back, recorded);
    assert.strictEqual('disabled' in back, false);
    assert.deepStrictEqual(snapshot(store), storeBefore);
  });

  test('AC5: the in-flight policy is stated to the user before they switch off', () => {
    assert.match(DISABLE_CONFIRMATION, /Ready to merge/);
    assert.match(DISABLE_CONFIRMATION, /session ends with the reload/);
    assert.match(DISABLE_CONFIRMATION, /Nothing is deleted/);
  });
});
