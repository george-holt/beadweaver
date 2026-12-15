import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LatencySample } from '../../../metrics/actionLatency';
import { openSetupCommand } from '../../../views/formCommands';
import { SetupPage, setupModel, type SetupDeps } from '../../../views/setupPage';
import type { SetupGitDetails } from '../../../views/setupGit';
import { renderSetup } from '../../../views/setupHtml';
import { pageOf, unwire, wire } from '../metrics/formRig';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

/**
 * bw-whwv: the setup tab opens at once from what needs no git; what git says is read off the host thread and posted to the
 * page afterwards, and a card the user picked before it arrived stays picked.
 */

function folder(): { home: string; repo: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-opens-'));
  const repo = path.join(base, 'team-repo');
  fs.mkdirSync(repo, { recursive: true });
  return { home: path.join(base, 'home'), repo };
}

const noMetrics = async (): Promise<string> => {
  throw new Error('no bd or dolt in this test');
};

/** Opens the page with `over` and records every message the host posts to it. */
function open(f: { home: string; repo: string }, over: Partial<SetupDeps>): { page: SetupPage; posted: Array<Record<string, unknown>> } {
  const page = SetupPage.show({ home: f.home, repoRoot: f.repo, metricsRunner: noMetrics, ...over });
  const posted: Array<Record<string, unknown>> = [];
  const original = page.panel.webview.postMessage.bind(page.panel.webview);
  page.panel.webview.postMessage = (m: unknown) => (posted.push(m as Record<string, unknown>), original(m));
  return { page, posted };
}

const details = (over: Partial<SetupGitDetails> = {}): SetupGitDetails => ({
  tracked: false,
  defaultBranch: 'main',
  branches: ['main', 'feature/x'],
  folder: { hasGit: true, userName: 'Ada', userEmail: 'ada@example.com' },
  ...over,
});

suite('setup page opens at once, git fills in after (bw-whwv)', () => {
  teardown(() => SetupPage.current?.panel.dispose());

  test('AC1: with a git read that never resolves the panel and its mode cards are there, nothing is suggested or checked', () => {
    const f = folder();
    const { page, posted } = open(f, { gitDetails: () => new Promise<SetupGitDetails>(() => undefined) });
    const html = page.panel.webview.html;
    assert.match(html, /id="mode-stealthOff"/);
    assert.match(html, /id="mode-stealthOn"/);
    assert.doesNotMatch(html, /<input type="radio" name="mode"[^>]*checked/, 'no card is checked before git is read');
    assert.doesNotMatch(html, /class="badge"/, 'nothing is suggested before git is read');
    assert.match(html, /Reading this folder(&#39;|')s git details/);
    assert.strictEqual(posted.some((m) => m.type === 'details'), false, 'the details have not arrived');
  });

  test('AC1: when git resolves the page is sent the suggestion, the branch list, the default branch and the missing identity', async () => {
    const f = folder();
    const { page, posted } = open(f, {
      gitDetails: async () => details({ folder: { hasGit: true }, branches: ['main', 'feature/x'] }),
    });
    await page.ready;
    const d = posted.find((m) => m.type === 'details') as Record<string, string>;
    assert.ok(d, JSON.stringify(posted));
    assert.strictEqual(d.suggested, 'stealthOn');
    assert.strictEqual(d.checked, 'stealthOn');
    assert.match(d.why, /does not track \.beads\/, so Stealth on is suggested/);
    assert.match(d.needsHtml as string, /id="git-name"/);
    assert.match(d.needsHtml as string, /id="git-email"/);
    assert.match(d.branchHint as string, /\(main\)/);
    assert.match(d.branchesHtml as string, /<option value="feature\/x"/);
    assert.strictEqual(d.placeholder, 'main');
  });

  test('AC1: tracked beads show the warning text and suggest Stealth off when the details arrive', async () => {
    const f = folder();
    const { page, posted } = open(f, { gitDetails: async () => details({ tracked: true }) });
    await page.ready;
    const d = posted.find((m) => m.type === 'details') as Record<string, unknown>;
    assert.strictEqual(d.suggested, 'stealthOff');
    assert.strictEqual(d.beadsTracked, true);
    assert.notStrictEqual(d.warning, '');
  });

  test('AC2: a card picked before the details arrive stays the checked one', async () => {
    const f = folder();
    let arrive!: (d: SetupGitDetails) => void;
    const { page, posted } = open(f, { gitDetails: () => new Promise<SetupGitDetails>((r) => (arrive = r)) });
    await page.handleMessage({ type: 'picked', mode: 'stealthOff' });
    arrive(details()); // git would suggest Stealth on
    await page.ready;
    const d = posted.find((m) => m.type === 'details') as Record<string, unknown>;
    assert.strictEqual(d.checked, 'stealthOff', 'the pick, not the suggestion');
    assert.strictEqual(d.suggested, 'stealthOn', 'the suggestion still shows as a badge');
  });

  test('AC2: the page applies details only while no card is checked, and tells the host each pick', () => {
    const f = folder();
    const html = renderSetup(setupModel({ home: f.home, repoRoot: f.repo }), 'n');
    assert.match(html, /if \(!mode\(\) && d\.checked\)/);
    assert.match(html, /vscode\.postMessage\(\{ type: 'picked', mode: mode\(\) \}\)/);
  });

  test('AC2: Save waits for the git details and uses them (no git on the host thread)', async () => {
    const f = folder();
    const shown: string[] = [];
    const { page } = open(f, {
      gitDetails: async () => details({ folder: { hasGit: true, userName: 'Ada', userEmail: 'ada@example.com' } }),
      reconcileRepo: () => [],
      notify: (m) => shown.push(m),
      checks: { git: async () => 'git version 2.51.0', bd: async () => 'bd version 1.3.1', claude: async () => '/usr/bin/claude', gh: async () => 'ok', commandsInstalled: () => true },
      originUrl: () => undefined,
    });
    await page.handleMessage({ type: 'choose', mode: 'stealthOff' });
    assert.strictEqual(SetupPage.current, undefined);
    assert.deepStrictEqual(shown, ['Saved: Stealth off.']);
  });
});

suite('opening the setup page runs no blocking git (bw-whwv AC3)', () => {
  test('setupModel with no git details runs no process and is the pending first paint', () => {
    const f = folder();
    const m = setupModel({ home: f.home, repoRoot: path.join(f.repo, 'does-not-exist') });
    assert.strictEqual(m.gitPending, true);
    assert.strictEqual(m.preselected, undefined);
    assert.deepStrictEqual(m.branches, []);
  });

  test('the setup page and its git reads call git only through gitAsync', () => {
    for (const file of ['src/views/setupPage.ts', 'src/views/setupGit.ts']) {
      const code = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
      assert.doesNotMatch(code, /\b(spawnSync|execFileSync|execSync)\b/, `${file} starts no synchronous process`);
      assert.doesNotMatch(code, /\b(beadsTracked|localBranches|defaultBranchOf|resolveMainRef|findMainRef)\s*\(/, `${file} calls no synchronous git helper`);
    }
    const git = fs.readFileSync(path.join(ROOT, 'src/views/setupGit.ts'), 'utf8');
    assert.match(git, /gitText\(/);
    assert.match(git, /beadsTrackedAsync\(/);
  });

  // The real-repository reads start git, so they live in the integration tier: src/test/integration/setupGit.test.ts.
});

suite('Choose Setup is timed to the setup page being drawn (bw-whwv AC4)', () => {
  let samples: LatencySample[];
  setup(() => {
    samples = [];
  });
  teardown(() => {
    unwire();
    SetupPage.current?.panel.dispose();
  });

  test('beadweaver.chooseSetup writes one ok sample with a paint mark for the setup view, before git has answered', async () => {
    const { forms } = wire(samples);
    const f = folder();
    const run = openSetupCommand({
      latency: forms,
      isOpen: () => SetupPage.current !== undefined,
      open: () => {
        SetupPage.show({ home: f.home, repoRoot: f.repo, metricsRunner: noMetrics, gitDetails: () => new Promise<SetupGitDetails>(() => undefined) });
        return true;
      },
    });
    run();
    assert.strictEqual(samples.length, 0, 'nothing is recorded before the page is drawn');
    await new Promise((r) => setTimeout(r, 30));
    const page = pageOf(SetupPage.current!);
    page.load();
    page.advance(400);
    assert.strictEqual(samples.length, 1);
    const s = samples[0];
    assert.deepStrictEqual([s.action, s.outcome, s.class], ['beadweaver.chooseSetup', 'ok', 'local form']);
    assert.ok(typeof s.marks.actual.shownMs === 'number', JSON.stringify(s.marks));
    assert.deepStrictEqual(s.views.map((v) => v.view), ['setup']);
  });

  test('a setup tab that is already open is only focused: nothing is timed', () => {
    const { forms } = wire(samples);
    const f = folder();
    SetupPage.show({ home: f.home, repoRoot: f.repo, metricsRunner: noMetrics });
    openSetupCommand({ latency: forms, isOpen: () => SetupPage.current !== undefined, open: () => true })();
    assert.strictEqual(samples.length, 0);
  });

  test('with no folder open the sample ends failed with the reason', () => {
    const { forms } = wire(samples);
    openSetupCommand({ latency: forms, isOpen: () => false, open: () => false })();
    assert.strictEqual(samples.length, 1);
    assert.deepStrictEqual([samples[0].outcome, samples[0].reason], ['failed', 'Setup: open a folder first.']);
  });

  test('the extension registers beadweaver.chooseSetup through openSetupCommand', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/extension.ts'), 'utf8');
    assert.match(src, /const openSetup = openSetupCommand\(/);
    assert.match(src, /registerTimed\('beadweaver\.chooseSetup', openSetup\)/);
  });
});
