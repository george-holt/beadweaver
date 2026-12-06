import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { dismissForMe, dismissScopes, promptText, shouldPrompt } from '../../../backend/snapshotPrompt';
import { recordMode } from '../../../backend/stealth';
import { projectName, projectSettingsPath, readProjectSettings } from '../../../settings/projectSettings';

function fixture(): { home: string; repo: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-snap-'));
  const repo = path.join(base, 'team-repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  return { home: path.join(base, 'home'), repo };
}

const inputs = (f: { home: string; repo: string }, over: Partial<Parameters<typeof shouldPrompt>[0]> = {}) => ({
  home: f.home,
  repoRoot: f.repo,
  teamSetting: true,
  legacyDismissed: false,
  tracked: true,
  ...over,
});

suite('snapshot prompt scope (bw-dfsv.1)', () => {
  test('a fresh repo is prompted', () => {
    assert.strictEqual(shouldPrompt(inputs(fixture())), true);
  });

  test('just me: recorded under the home folder, keyed by repo, and the repo is untouched', () => {
    const f = fixture();
    const before = fs.readdirSync(f.repo).sort();
    dismissForMe(f.home, f.repo);
    assert.strictEqual(readProjectSettings(f.home, projectName(f.repo)).snapshotPromptDismissed, true);
    assert.ok(projectSettingsPath(f.home, projectName(f.repo)).startsWith(f.home));
    assert.deepStrictEqual(fs.readdirSync(f.repo).sort(), before);
    assert.strictEqual(shouldPrompt(inputs(f)), false);
  });

  test('just me keeps the other settings the file holds, including a recorded mode', () => {
    const f = fixture();
    recordMode(f.home, f.repo, 'stealthOn', 'checkout');
    dismissForMe(f.home, f.repo);
    const read = readProjectSettings(f.home, projectName(f.repo));
    assert.deepStrictEqual({ mode: read.mode, dismissed: read.snapshotPromptDismissed }, { mode: 'stealthOn', dismissed: true });
  });

  test('everyone on this repo: the workspace setting turns the prompt off, and the home file is not needed', () => {
    const f = fixture();
    assert.strictEqual(shouldPrompt(inputs(f, { teamSetting: false })), false);
    assert.strictEqual(fs.existsSync(projectSettingsPath(f.home, projectName(f.repo))), false);
  });

  test('the older per-workspace dismissal is still honoured', () => {
    assert.strictEqual(shouldPrompt(inputs(fixture(), { legacyDismissed: true })), false);
  });

  test('the team answer is offered in Shared and unset repos, never in Stealth', () => {
    const f = fixture();
    assert.deepStrictEqual(dismissScopes({ home: f.home, repoRoot: f.repo }), ['me', 'team']);
    recordMode(f.home, f.repo, 'stealthOff');
    assert.deepStrictEqual(dismissScopes({ home: f.home, repoRoot: f.repo }), ['me', 'team']);
    recordMode(f.home, f.repo, 'stealthOn', 'checkout');
    assert.deepStrictEqual(dismissScopes({ home: f.home, repoRoot: f.repo }), ['me']);
  });

  test('Stealth over a tracked .beads/ is not prompted (it would edit a tracked file); untracked is', () => {
    const f = fixture();
    recordMode(f.home, f.repo, 'stealthOn', 'checkout');
    assert.strictEqual(shouldPrompt(inputs(f, { tracked: true })), false);
    assert.strictEqual(shouldPrompt(inputs(f, { tracked: false })), true);
  });

  test('the text says whether config.yaml is tracked, so Stealth is not told its file is shared', () => {
    const f = fixture();
    assert.match(promptText({ home: f.home, repoRoot: f.repo, tracked: true }), /a tracked file/);
    recordMode(f.home, f.repo, 'stealthOn', 'checkout');
    const text = promptText({ home: f.home, repoRoot: f.repo, tracked: false });
    assert.match(text, /not tracked here/);
    assert.doesNotMatch(text, /a tracked file/);
  });
});
