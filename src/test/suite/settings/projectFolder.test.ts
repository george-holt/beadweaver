import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { outsideBeadsDir } from '../../../backend/repositoryPath';
import { adoptProject, findAdoptableProjects, migrateLegacyProjectFile, migrateLegacyStore, recordProjectLocation } from '../../../settings/projectFolder';
import { legacyProjectSettingsPath, projectName, projectSettingsPath, readProjectSettings } from '../../../settings/projectSettings';

const kitKey = require('../../../../kit/hooks/lib/project-key.js') as { projectKey(r: string): string; projectSettingsFile(h: string, k: string): string };

/** A scratch folder holding a home and any number of fake clones (a `.git` directory each). */
function scratch(): { root: string; home: string; clone: (...parts: string[]) => string } {
  // The real path: macOS temp is /var, a symlink to /private/var, and a key is made from the real path while the folder exists
  // (kit/hooks/lib/project-key.js), so a key taken after the clone is deleted must start from the same spelling (bw-bygh).
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-egej5-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  return {
    root,
    home,
    clone: (...parts) => {
      const dir = path.join(root, ...parts);
      fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
      return dir;
    },
  };
}

const write = (file: string, v: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(v));
};

suite('a project\'s settings folder (bw-egej.5)', () => {
  test('two clones in folders of the same name keep separate settings files', () => {
    const s = scratch();
    const a = s.clone('one', 'app');
    const b = s.clone('two', 'app');
    assert.notStrictEqual(projectName(a), projectName(b));
    assert.ok(projectName(a).startsWith('app-') && /^app-[0-9a-f]{6}$/.test(projectName(a)), projectName(a));
    assert.notStrictEqual(projectSettingsPath(s.home, projectName(a)), projectSettingsPath(s.home, projectName(b)));
    assert.strictEqual(path.basename(projectSettingsPath(s.home, projectName(a))), 'settings.json');
    write(projectSettingsPath(s.home, projectName(a)), { gateCommands: ['npm test'] });
    write(projectSettingsPath(s.home, projectName(b)), { gateCommands: ['make check'] });
    assert.deepStrictEqual(readProjectSettings(s.home, projectName(a)).gateCommands, ['npm test']);
    assert.deepStrictEqual(readProjectSettings(s.home, projectName(b)).gateCommands, ['make check']);
  });

  test('a bead worktree and any folder inside the clone give the main checkout\'s key, not their own', () => {
    const s = scratch();
    const main = s.clone('app');
    const wt = path.join(s.root, 'wt', 'bw-abcd');
    fs.mkdirSync(wt, { recursive: true });
    fs.mkdirSync(path.join(main, '.git', 'worktrees', 'bw-abcd'), { recursive: true });
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'bw-abcd').replace(/\\/g, '/')}\n`);
    fs.mkdirSync(path.join(main, 'src'));
    assert.strictEqual(projectName(wt), projectName(main));
    assert.strictEqual(projectName(path.join(main, 'src')), projectName(main));
  });

  test('the kit\'s resolver and the extension name the same file (one path function)', () => {
    const s = scratch();
    const repo = s.clone('app');
    assert.strictEqual(kitKey.projectKey(repo), projectName(repo));
    assert.strictEqual(kitKey.projectSettingsFile(s.home, projectName(repo)), projectSettingsPath(s.home, projectName(repo)));
  });

  test('the kit\'s recorded target branch is read from the project folder, per clone', () => {
    const s = scratch();
    const a = s.clone('one', 'app');
    const b = s.clone('two', 'app');
    write(projectSettingsPath(s.home, projectName(a)), { targetBranch: 'release' });
    const { recordedTargetBranch } = require('../../../../kit/hooks/lib/main-branch.js') as { recordedTargetBranch(r: string): string | null };
    const previous = process.env.BEADWEAVER_HOME;
    process.env.BEADWEAVER_HOME = s.home;
    try {
      assert.strictEqual(recordedTargetBranch(a), 'release');
      assert.strictEqual(recordedTargetBranch(b), null);
    } finally {
      if (previous === undefined) {
        delete process.env.BEADWEAVER_HOME;
      } else {
        process.env.BEADWEAVER_HOME = previous;
      }
    }
  });

  suite('the one-time move of <name>.json', () => {
    test('moves the old file into the clone\'s folder, once: the file is gone and a second clone of the name starts empty', () => {
      const s = scratch();
      const a = s.clone('one', 'app');
      const b = s.clone('two', 'app');
      write(legacyProjectSettingsPath(s.home, 'app'), { gateCommands: ['npm test'], idPrefix: 'bw' });
      assert.deepStrictEqual(migrateLegacyProjectFile(s.home, a), { moved: true });
      assert.strictEqual(fs.existsSync(legacyProjectSettingsPath(s.home, 'app')), false);
      assert.deepStrictEqual(readProjectSettings(s.home, projectName(a)).gateCommands, ['npm test']);
      assert.strictEqual(readProjectSettings(s.home, projectName(a)).idPrefix, 'bw');
      assert.deepStrictEqual(migrateLegacyProjectFile(s.home, b), { moved: false });
      assert.deepStrictEqual(readProjectSettings(s.home, projectName(b)).gateCommands, []);
    });

    test('never overwrites a folder that already has settings, and a repeat is a no-op', () => {
      const s = scratch();
      const a = s.clone('app');
      write(projectSettingsPath(s.home, projectName(a)), { gateCommands: ['new'] });
      write(legacyProjectSettingsPath(s.home, 'app'), { gateCommands: ['old'] });
      assert.deepStrictEqual(migrateLegacyProjectFile(s.home, a), { moved: false });
      assert.deepStrictEqual(readProjectSettings(s.home, projectName(a)).gateCommands, ['new']);
      assert.strictEqual(fs.existsSync(legacyProjectSettingsPath(s.home, 'app')), true);
    });

    test('stray files named for a bead worktree are left alone', () => {
      const s = scratch();
      const a = s.clone('app');
      write(legacyProjectSettingsPath(s.home, 'bw-gfmd'), { gateCommands: ['x'] });
      write(legacyProjectSettingsPath(s.home, 'bw-smgt.2'), {});
      assert.deepStrictEqual(migrateLegacyProjectFile(s.home, a), { moved: false });
      assert.deepStrictEqual(fs.readdirSync(path.join(s.home, 'projects')).sort(), ['bw-gfmd.json', 'bw-smgt.2.json']);
    });
  });

  suite('a Stealth repo\'s outside bead store', () => {
    const seedStore = (dir: string, marker: string): void => {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'marker'), marker);
    };

    test('two same-named clones get separate stores, and a worktree resolves to its main checkout\'s', () => {
      const s = scratch();
      const a = s.clone('one', 'app');
      const b = s.clone('two', 'app');
      assert.notStrictEqual(outsideBeadsDir(s.home, a), outsideBeadsDir(s.home, b));
      assert.strictEqual(outsideBeadsDir(s.home, a), path.join(s.home, 'stores', projectName(a), '.beads'));
    });

    test('the old stores/<name> is renamed to the clone\'s key once, whole, and never over an existing store', () => {
      const s = scratch();
      const a = s.clone('one', 'app');
      const b = s.clone('two', 'app');
      seedStore(path.join(s.home, 'stores', 'app', '.beads'), 'beads');
      assert.deepStrictEqual(migrateLegacyStore(s.home, a), { moved: true });
      assert.strictEqual(fs.readFileSync(path.join(outsideBeadsDir(s.home, a), 'marker'), 'utf8'), 'beads');
      assert.strictEqual(fs.existsSync(path.join(s.home, 'stores', 'app')), false);
      assert.deepStrictEqual(migrateLegacyStore(s.home, b), { moved: false });
      assert.strictEqual(fs.existsSync(outsideBeadsDir(s.home, b)), false);
      assert.deepStrictEqual(migrateLegacyStore(s.home, a), { moved: false });

      const c = s.clone('three', 'tool');
      seedStore(path.join(s.home, 'stores', 'tool', '.beads'), 'old');
      seedStore(outsideBeadsDir(s.home, c), 'new');
      assert.deepStrictEqual(migrateLegacyStore(s.home, c), { moved: false });
      assert.strictEqual(fs.readFileSync(path.join(outsideBeadsDir(s.home, c), 'marker'), 'utf8'), 'new');
      assert.strictEqual(fs.readFileSync(path.join(s.home, 'stores', 'tool', '.beads', 'marker'), 'utf8'), 'old');
    });

    test('adopting a moved repo\'s settings takes its store along', () => {
      const s = scratch();
      const was = s.clone('old', 'app');
      write(projectSettingsPath(s.home, projectName(was)), {});
      recordProjectLocation(s.home, was);
      seedStore(outsideBeadsDir(s.home, was), 'beads');
      const oldKey = projectName(was);
      fs.rmSync(was, { recursive: true, force: true });
      const now = s.clone('new', 'app');
      assert.deepStrictEqual(adoptProject(s.home, now, oldKey), { adopted: true });
      assert.strictEqual(fs.readFileSync(path.join(outsideBeadsDir(s.home, now), 'marker'), 'utf8'), 'beads');
      assert.strictEqual(fs.existsSync(path.join(s.home, 'stores', oldKey)), false);
    });
  });

  suite('adopting a folder after a repo moves', () => {
    function movedRepo() {
      const s = scratch();
      const was = s.clone('old', 'app');
      write(projectSettingsPath(s.home, projectName(was)), { gateCommands: ['npm test'] });
      recordProjectLocation(s.home, was);
      fs.rmSync(was, { recursive: true, force: true }); // the repo moved: nothing lives there any more
      const now = s.clone('new', 'app');
      return { s, was, now, oldKey: projectName(was) };
    }

    test('offers the same-named folder whose checkout is gone, and adopting moves its settings to the new key', () => {
      const { s, was, now, oldKey } = movedRepo();
      const found = findAdoptableProjects(s.home, now);
      assert.deepStrictEqual(found, [{ key: oldKey, was }]);
      assert.deepStrictEqual(adoptProject(s.home, now, oldKey), { adopted: true });
      assert.deepStrictEqual(readProjectSettings(s.home, projectName(now)).gateCommands, ['npm test']);
      assert.strictEqual(fs.existsSync(path.join(s.home, 'projects', oldKey)), false);
      assert.deepStrictEqual(findAdoptableProjects(s.home, now), []);
    });

    test('does not offer a folder whose checkout is still there (another clone), a different name, or one with no recorded location', () => {
      const s = scratch();
      const live = s.clone('one', 'app');
      write(projectSettingsPath(s.home, projectName(live)), { gateCommands: ['a'] });
      recordProjectLocation(s.home, live);
      const other = s.clone('x', 'other');
      write(projectSettingsPath(s.home, projectName(other)), {});
      recordProjectLocation(s.home, other);
      fs.rmSync(other, { recursive: true, force: true });
      const unrecorded = s.clone('y', 'app');
      write(projectSettingsPath(s.home, projectName(unrecorded)), {});
      fs.rmSync(unrecorded, { recursive: true, force: true });
      const now = s.clone('two', 'app');
      assert.deepStrictEqual(findAdoptableProjects(s.home, now), []);
    });

    test('offers nothing, and adopts nothing, once this folder has settings of its own', () => {
      const { s, now, oldKey } = movedRepo();
      write(projectSettingsPath(s.home, projectName(now)), { gateCommands: ['mine'] });
      assert.deepStrictEqual(findAdoptableProjects(s.home, now), []);
      assert.deepStrictEqual(adoptProject(s.home, now, oldKey), { adopted: false });
      assert.deepStrictEqual(readProjectSettings(s.home, projectName(now)).gateCommands, ['mine']);
      assert.strictEqual(fs.existsSync(projectSettingsPath(s.home, oldKey)), true);
    });
  });
});
