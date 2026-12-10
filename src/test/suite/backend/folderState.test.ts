import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { classifyFolder } from '../../../backend/folderState';

/** A fresh temp folder; `files` are made inside it (a name ending in `/` is a folder). */
function folder(files: string[] = []): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-folderstate-'));
  for (const f of files) {
    if (f.endsWith('/')) {
      fs.mkdirSync(path.join(dir, f), { recursive: true });
    } else {
      fs.writeFileSync(path.join(dir, f), 'x');
    }
  }
  return dir;
}

suite('folder state (bw-feqw)', () => {
  test('an empty folder with no git is empty-no-git', () => {
    assert.strictEqual(classifyFolder(folder()), 'empty-no-git');
  });

  test('a git repo with no .beads is git-no-store', () => {
    assert.strictEqual(classifyFolder(folder(['.git/'])), 'git-no-store');
    assert.strictEqual(classifyFolder(folder(['.git/', 'README.md'])), 'git-no-store');
  });

  test('a git worktree (.git is a file) with no .beads is git-no-store', () => {
    assert.strictEqual(classifyFolder(folder(['.git'])), 'git-no-store');
  });

  test('files but no git is nonempty-no-git', () => {
    assert.strictEqual(classifyFolder(folder(['README.md'])), 'nonempty-no-git');
    assert.strictEqual(classifyFolder(folder(['src/'])), 'nonempty-no-git');
  });

  test('a .beads folder is ready, with or without git', () => {
    assert.strictEqual(classifyFolder(folder(['.git/', '.beads/'])), 'ready');
    assert.strictEqual(classifyFolder(folder(['.beads/'])), 'ready');
  });

  test('a folder that does not exist is not classified as set up', () => {
    assert.strictEqual(classifyFolder(path.join(folder(), 'missing')), 'empty-no-git');
  });
});
