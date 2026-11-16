import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readProjectSettings, writeProjectLanding } from '../../../settings/projectSettings';
import { recordMode, stealthLanding } from '../../../backend/stealth';

/** bw-perw AC1 and AC3: how a Stealth repo's beads land (pull request or local) is a per-repo choice, with a default from origin. */
suite('stealth landing choice', () => {
  const GITHUB = 'https://github.com/team/repo.git';
  const ADO = 'https://dev.azure.com/org/proj/_git/repo';
  let root: string;
  let home: string;
  let repo: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landing-'));
    home = path.join(root, 'home');
    repo = path.join(root, 'repo');
    fs.mkdirSync(home);
    fs.mkdirSync(repo);
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  test('AC1: the choice is read from and written to the project settings file, beside mode', () => {
    recordMode(home, repo, 'stealth');
    assert.strictEqual(readProjectSettings(home, 'repo').landing, undefined, 'absent until chosen');
    writeProjectLanding(home, 'repo', 'local');
    const s = readProjectSettings(home, 'repo');
    assert.strictEqual(s.landing, 'local');
    assert.strictEqual(s.mode, 'stealth', 'mode kept');
    writeProjectLanding(home, 'repo', 'pullRequest');
    assert.strictEqual(readProjectSettings(home, 'repo').landing, 'pullRequest');
    writeProjectLanding(home, 'repo', undefined);
    assert.strictEqual(readProjectSettings(home, 'repo').landing, undefined, 'cleared');
  });

  test('AC1: an unknown value reads as no choice', () => {
    fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
    fs.writeFileSync(path.join(home, 'projects', 'repo.json'), JSON.stringify({ landing: 'carrier-pigeon' }));
    assert.strictEqual(readProjectSettings(home, 'repo').landing, undefined);
  });

  test('AC3: with no choice, a non-GitHub origin lands locally and a GitHub origin keeps pull-request landing', () => {
    assert.strictEqual(stealthLanding(home, repo, ADO), 'local');
    assert.strictEqual(stealthLanding(home, repo, undefined), 'local', 'no origin at all cannot open a pull request');
    assert.strictEqual(stealthLanding(home, repo, GITHUB), 'pullRequest');
  });

  test('AC3: a recorded choice wins over the origin', () => {
    writeProjectLanding(home, 'repo', 'pullRequest');
    assert.strictEqual(stealthLanding(home, repo, ADO), 'pullRequest');
    writeProjectLanding(home, 'repo', 'local');
    assert.strictEqual(stealthLanding(home, repo, GITHUB), 'local');
  });
});
