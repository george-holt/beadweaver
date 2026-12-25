import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type * as vscode from 'vscode';
import { selectRepository } from '../../../views/selectRepository';
import { MODE_OPTIONS, STORE_OPTIONS, outsideStoreDir, storeEnv, TRACKED_BEADS_WARNING, isStealth, modeWarning, recommendedMode, repoMode } from '../../../backend/stealth';
import { projectName, projectSettingsPath, readProjectSettings, writeProjectTargetBranch } from '../../../settings/projectSettings';
import { SetupPage, applyChoice, setupModel, type SetupDeps } from '../../../views/setupPage';
import type { DependencyPorts } from '../../../views/setupChecks';
import { renderSetup } from '../../../views/setupHtml';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

/** Every file under `dir` with its size and bytes, so "the repo is unchanged" is a comparison, not a hope. */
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

function fixture(trackBeads: boolean): { home: string; repo: string; tracked: () => boolean } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-setup-'));
  const repo = path.join(base, 'team-repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n');
  if (trackBeads) {
    fs.mkdirSync(path.join(repo, '.beads'));
  }
  return { home: path.join(base, 'home'), repo, tracked: () => trackBeads };
}

suite('setup landing choice (bw-perw AC5)', () => {
  test('a Stealth save records the landing choice, an empty one clears it, and the page model and html show it', async () => {
    const f = fixture(false);
    const deps = { home: f.home, repoRoot: f.repo, tracked: f.tracked };
    assert.strictEqual((await applyChoice(deps, { mode: 'stealthOn', storeLocation: 'checkout', landing: 'local' })).ok, true);
    assert.strictEqual(readProjectSettings(f.home, projectName(f.repo)).landing, 'local');
    const model = setupModel(deps);
    assert.strictEqual(model.landing, 'local');
    const html = renderSetup(model, 'n');
    assert.match(html, /id="landing"/);
    assert.match(html, /<option value="local" selected>/);
    assert.strictEqual((await applyChoice(deps, { mode: 'stealthOn', storeLocation: 'checkout', landing: '' })).ok, true);
    assert.strictEqual(readProjectSettings(f.home, projectName(f.repo)).landing, undefined);
    assert.strictEqual(setupModel(deps).landing, '');
  });

  test('a message without the field, or an unknown value, leaves the recorded landing alone; Shared never records one', async () => {
    const f = fixture(false);
    const deps = { home: f.home, repoRoot: f.repo, tracked: f.tracked };
    await applyChoice(deps, { mode: 'stealthOn', storeLocation: 'checkout', landing: 'pullRequest' });
    await applyChoice(deps, { mode: 'stealthOn', storeLocation: 'checkout' });
    assert.strictEqual(readProjectSettings(f.home, projectName(f.repo)).landing, 'pullRequest');
    assert.strictEqual((await applyChoice(deps, { mode: 'stealthOn', storeLocation: 'checkout', landing: 'bogus' })).ok, false);
    assert.strictEqual(readProjectSettings(f.home, projectName(f.repo)).landing, 'pullRequest');
    const g = fixture(false);
    await applyChoice({ home: g.home, repoRoot: g.repo, tracked: g.tracked }, { mode: 'stealthOff', landing: 'local' });
    assert.strictEqual(readProjectSettings(g.home, projectName(g.repo)).landing, undefined);
  });
});

suite('setup choice (bw-dfsv.1)', () => {
  test('a repo with no recorded mode reads as unrecorded Shared, so the page is due', () => {
    const f = fixture(false);
    const read = repoMode(f.home, f.repo);
    assert.deepStrictEqual({ mode: read.mode, recorded: read.recorded }, { mode: 'stealthOff', recorded: false });
    assert.strictEqual(isStealth(f.home, f.repo), false);
    assert.strictEqual(setupModel({ home: f.home, repoRoot: f.repo, tracked: f.tracked }).recorded, undefined);
  });

  test('choosing a mode persists it to the project file under the temp home and leaves the repo untouched', async () => {
    const f = fixture(false);
    const before = snapshot(f.repo);
    const chosen: string[] = [];
    const r = await applyChoice({ home: f.home, repoRoot: f.repo, tracked: f.tracked, onChosen: (m) => chosen.push(m) }, { type: 'choose', mode: 'stealthOn', storeLocation: 'checkout' });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(chosen, ['stealthOn']);
    const file = projectSettingsPath(f.home, projectName(f.repo));
    assert.ok(fs.existsSync(file), 'the project file is written under the home folder');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).mode, 'stealthOn');
    assert.deepStrictEqual(repoMode(f.home, f.repo), { mode: 'stealthOn', recorded: true, storeLocation: 'checkout' });
    assert.deepStrictEqual(snapshot(f.repo), before, 'no file in the repo changed, appeared or went');
  });

  test('a recorded choice keeps the other project settings, and Shared drops a store location', async () => {
    const f = fixture(false);
    const file = projectSettingsPath(f.home, projectName(f.repo));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ sessionCap: 3, futureKey: 'kept' }));
    await applyChoice({ home: f.home, repoRoot: f.repo, tracked: f.tracked }, { mode: 'stealthOn', storeLocation: 'checkout' });
    await applyChoice({ home: f.home, repoRoot: f.repo, tracked: f.tracked }, { mode: 'stealthOff', storeLocation: 'checkout' });
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(raw.futureKey, 'kept');
    assert.strictEqual(raw.sessionCap, 3);
    assert.strictEqual(raw.storeLocation, undefined);
    assert.strictEqual(readProjectSettings(f.home, projectName(f.repo)).mode, 'stealthOff');
  });

  test('a project file written before the rename ("shared" / "stealth") reads as Stealth off / on and keeps its other keys (bw-gmwb)', async () => {
    for (const [old, now] of [['shared', 'stealthOff'], ['stealth', 'stealthOn']] as const) {
      const f = fixture(false);
      const file = projectSettingsPath(f.home, projectName(f.repo));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ mode: old, storeLocation: 'home', gateCommands: ['npm test'] }));
      assert.strictEqual(readProjectSettings(f.home, projectName(f.repo)).mode, now);
      assert.deepStrictEqual(repoMode(f.home, f.repo), { mode: now, recorded: true, storeLocation: 'home' });
      assert.strictEqual(isStealth(f.home, f.repo), now === 'stealthOn');
      assert.deepStrictEqual(readProjectSettings(f.home, projectName(f.repo)).gateCommands, ['npm test']);
      // choosing again writes the new value, never the old one
      await applyChoice({ home: f.home, repoRoot: f.repo, tracked: f.tracked }, { mode: now, storeLocation: 'home' });
      assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).mode, now);
    }
  });

  test('a missing or unknown mode records nothing', async () => {
    const f = fixture(false);
    assert.strictEqual((await applyChoice({ home: f.home, repoRoot: f.repo, tracked: f.tracked }, { type: 'choose' })).ok, false);
    assert.strictEqual((await applyChoice({ home: f.home, repoRoot: f.repo, tracked: f.tracked }, { mode: 'sneaky' })).ok, false);
    assert.strictEqual(fs.existsSync(path.join(f.home, 'projects')), false);
  });
});

suite('setup page closes on a saved choice (bw-hzqw)', () => {
  const noMetrics = async (): Promise<string> => {
    throw new Error('no bd or dolt in this test');
  };
  const present: DependencyPorts = {
    git: async () => 'git version 2.51.0',
    bd: async () => 'bd version 1.3.1',
    claude: async () => '/usr/bin/claude',
    gh: async () => 'ok',
    commandsInstalled: () => true,
  };
  // This tier starts no process, so the repo reconcile step is off (`reconcileRepo: () => []`; a folder with no git now lists
  // the noGit change instead of nothing, bw-pwys; its own tests are src/test/integration/setupSave.test.ts) and every tool
  // the dependency check probes is a stub.
  const open = (f: { home: string; repo: string; tracked: () => boolean }, over: Partial<SetupDeps> = {}) => {
    const shown: Array<{ message: string; level: string }> = [];
    const page = SetupPage.show({
      home: f.home,
      repoRoot: f.repo,
      tracked: f.tracked,
      metricsRunner: noMetrics,
      folder: () => ({ hasGit: true, userName: 'set', userEmail: 'set' }),
      reconcileRepo: () => [],
      checks: present,
      originUrl: () => undefined,
      notify: (message, level) => shown.push({ message, level }),
      ...over,
    });
    return { page, shown };
  };
  teardown(() => SetupPage.current?.panel.dispose());

  test('a missing tool keeps the panel open, shows nothing as a notification, posts the plan with its fix, and records nothing (bw-mmxu AC4)', async () => {
    const f = fixture(false);
    const { page, shown } = open(f, { checks: { ...present, bd: async () => undefined } });
    const posted: Array<{ type?: string; missing?: Array<{ id: string; fix: { text: string } }> }> = [];
    const original = page.panel.webview.postMessage.bind(page.panel.webview);
    page.panel.webview.postMessage = (m: unknown) => (posted.push(m as (typeof posted)[number]), original(m));
    await page.handleMessage({ type: 'choose', mode: 'stealthOff' });
    assert.strictEqual(SetupPage.current, page, 'still open');
    assert.deepStrictEqual(shown, []);
    const plan = posted.find((m) => m.type === 'plan');
    assert.deepStrictEqual(plan?.missing?.map((m) => m.id), ['bd']);
    assert.ok((plan?.missing?.[0].fix.text ?? '').length > 0, 'the page is told how to fix it');
    assert.strictEqual(fs.existsSync(projectSettingsPath(f.home, projectName(f.repo))), false, 'no mode recorded');
  });

  test('a residual warning (the user kept a store syncing to the code remote) is shown at warning level (bw-mmxu AC5)', async () => {
    const f = fixture(false);
    fs.mkdirSync(path.join(f.repo, '.beads'));
    fs.writeFileSync(path.join(f.repo, '.beads', 'config.yaml'), 'sync.remote: git+https://example.invalid/team.git\n');
    const { page, shown } = open(f, { syncKept: () => true });
    await page.handleMessage({ type: 'choose', mode: 'stealthOff' });
    assert.strictEqual(SetupPage.current, undefined);
    assert.strictEqual(shown.length, 1);
    assert.strictEqual(shown[0].level, 'warning');
    assert.match(shown[0].message, /still syncs to git\+https:\/\/example\.invalid\/team\.git/);
  });

  test('a successful save disposes the panel and shows the saved message as an information notification', async () => {
    const f = fixture(false);
    const { page, shown } = open(f);
    assert.strictEqual(SetupPage.current, page);
    await page.handleMessage({ type: 'choose', mode: 'stealthOff' });
    assert.strictEqual(SetupPage.current, undefined, 'the panel is gone');
    assert.deepStrictEqual(shown, [{ message: 'Saved: Stealth off.', level: 'info' }]);
  });

  test('a save with a warning shows it at warning level', async () => {
    const f = fixture(true);
    const { shown, page } = open(f);
    await page.handleMessage({ type: 'choose', mode: 'stealthOn', storeLocation: 'checkout' });
    assert.strictEqual(SetupPage.current, undefined);
    assert.strictEqual(shown.length, 1);
    assert.strictEqual(shown[0].level, 'warning');
    assert.ok(shown[0].message.includes(TRACKED_BEADS_WARNING), shown[0].message);
  });

  test('a failed save keeps the panel open, shows nothing as a notification, and posts the error to the status line', async () => {
    const f = fixture(false);
    const { page, shown } = open(f);
    const posted: unknown[] = [];
    const original = page.panel.webview.postMessage.bind(page.panel.webview);
    page.panel.webview.postMessage = (m: unknown) => (posted.push(m), original(m));
    await page.handleMessage({ type: 'choose' });
    assert.strictEqual(SetupPage.current, page, 'still open');
    assert.deepStrictEqual(shown, []);
    assert.ok(posted.some((m) => (m as { type?: string; message?: string }).type === 'status' && (m as { message: string }).message === 'Choose Stealth on or Stealth off first.'), JSON.stringify(posted));
  });

  test('the page header names the bead store folder and has a Change... button (bw-huzd AC1)', () => {
    const f = fixture(false);
    const html = renderSetup(setupModel({ home: f.home, repoRoot: f.repo, tracked: f.tracked }), 'n');
    assert.match(html, /<strong>Bead store:<\/strong> <span id="store-folder">[^<]*team-repo[^<]*<\/span> <button type="button" class="btn" id="change-store">Change\.\.\.<\/button>/);
    assert.ok(html.indexOf('id="store-row"') < html.indexOf('<h1>'), 'the row is at the top of the page');
    assert.match(html, /type: 'changeStore'/);
  });

  test('Change... picks another folder and the page is shown again for it (bw-huzd AC2)', async () => {
    const f = fixture(false);
    const other = fixture(false);
    const shownFor: string[] = [];
    let picks = 0;
    const { page } = open(f, {
      changeStore: async () => (picks++, path.join(other.repo, '.beads')),
      reopen: () => {
        const again = open(other);
        shownFor.push(setupModel({ home: other.home, repoRoot: other.repo }).repoName);
        assert.strictEqual(SetupPage.current, again.page);
      },
    });
    await page.handleMessage({ type: 'changeStore' });
    assert.strictEqual(picks, 1);
    assert.notStrictEqual(SetupPage.current, page, 'the first page is gone');
    assert.deepStrictEqual(shownFor, [projectName(other.repo)]);
    assert.notStrictEqual(projectName(other.repo), projectName(f.repo), 'the new page is about the other folder');
    assert.strictEqual(setupModel({ home: other.home, repoRoot: other.repo }).storeFolder, other.repo);
  });

  test('a cancelled Change... leaves the page open and does not reopen it (bw-huzd AC2)', async () => {
    const f = fixture(false);
    let reopened = 0;
    const { page } = open(f, { changeStore: async () => undefined, reopen: () => void reopened++ });
    await page.handleMessage({ type: 'changeStore' });
    assert.strictEqual(SetupPage.current, page);
    assert.strictEqual(reopened, 0);
  });

  test('in Stealth, Change... saves the folder under the home folder and leaves the repo and .vscode/settings.json alone (bw-huzd AC3)', async () => {
    const f = fixture(false);
    const other = fixture(false);
    fs.mkdirSync(path.join(other.repo, '.beads'), { recursive: true });
    assert.strictEqual((await applyChoice({ home: f.home, repoRoot: f.repo, tracked: f.tracked }, { mode: 'stealthOn', storeLocation: 'checkout' })).ok, true);
    const before = snapshot(f.repo);
    const workspace = {
      workspaceFolders: [{ uri: { fsPath: f.repo, scheme: 'file', path: f.repo } }],
      getConfiguration: () => ({ update: async () => assert.fail('a workspace setting was written in Stealth') }),
    } as unknown as typeof vscode.workspace;
    const window = { showOpenDialog: async () => [{ fsPath: other.repo }], showWarningMessage: async () => undefined } as unknown as typeof vscode.window;
    const { page } = open(f, { changeStore: () => selectRepository(window, workspace, { home: f.home, onSaved: () => undefined }), reopen: () => undefined });
    await page.handleMessage({ type: 'changeStore' });
    assert.strictEqual(readProjectSettings(f.home, projectName(f.repo)).repositoryPath, path.join(other.repo, '.beads'));
    assert.deepStrictEqual(snapshot(f.repo), before, 'the repository is unchanged');
    assert.ok(!fs.existsSync(path.join(f.repo, '.vscode', 'settings.json')));
  });

  test('Choose Setup opens a fresh page after the first closed itself', async () => {
    const f = fixture(false);
    const first = open(f);
    await first.page.handleMessage({ type: 'choose', mode: 'stealthOff' });
    assert.strictEqual(SetupPage.current, undefined);
    const second = open(f);
    assert.notStrictEqual(second.page, first.page);
    assert.strictEqual(SetupPage.current, second.page);
  });
});

suite('setup page lists changes for approval (bw-mmxu AC2)', () => {
  test('the page has a hidden approval section with Approve and Decline, and its script parses and sends the approved ids', () => {
    const f = fixture(false);
    const html = renderSetup(setupModel({ home: f.home, repoRoot: f.repo, tracked: f.tracked }), 'n');
    assert.match(html, /id="plan"[^>]*hidden/);
    assert.match(html, /id="approve"/);
    assert.match(html, /id="decline"/);
    assert.match(html, /approve: pending\.changes\.map\(\(c\) => c\.id\)/, 'Approve sends the ids of the changes the user was shown');
    assert.match(html, /Teammates will see it\. /);
    const script = /<script nonce="n">([\s\S]*)<\/script>/.exec(html)![1];
    assert.doesNotThrow(() => new Function('acquireVsCodeApi', 'document', 'window', script.replace(/\bconst vscode = acquireVsCodeApi\(\);/, 'const vscode = acquireVsCodeApi();') + '\nreturn 0;'), 'the inline script is valid JavaScript');
  });
});

suite('setup recommendation (bw-dfsv.1)', () => {
  test('tracked .beads/ pre-selects Shared; untracked pre-selects Stealth', () => {
    assert.strictEqual(recommendedMode(true), 'stealthOff');
    assert.strictEqual(recommendedMode(false), 'stealthOn');
    const tracked = fixture(true);
    const untracked = fixture(false);
    assert.strictEqual(setupModel({ home: tracked.home, repoRoot: tracked.repo, tracked: tracked.tracked }).preselected, 'stealthOff');
    assert.strictEqual(setupModel({ home: untracked.home, repoRoot: untracked.repo, tracked: untracked.tracked }).preselected, 'stealthOn');
    assert.match(renderSetup(setupModel({ home: untracked.home, repoRoot: untracked.repo, tracked: untracked.tracked }), 'n'), /id="mode-stealthOn" value="stealthOn" checked/);
    assert.match(renderSetup(setupModel({ home: tracked.home, repoRoot: tracked.repo, tracked: tracked.tracked }), 'n'), /id="mode-stealthOff" value="stealthOff" checked/);
  });

  test('neither recommendation is applied without the user\'s pick', () => {
    for (const trackBeads of [true, false]) {
      const f = fixture(trackBeads);
      setupModel({ home: f.home, repoRoot: f.repo, tracked: f.tracked });
      renderSetup(setupModel({ home: f.home, repoRoot: f.repo, tracked: f.tracked }), 'n');
      assert.strictEqual(repoMode(f.home, f.repo).recorded, false);
      assert.strictEqual(fs.existsSync(f.home), false, 'nothing is written under the home folder either');
    }
  });
});

suite('stealth over tracked beads (bw-dfsv.1)', () => {
  test('choosing Stealth where .beads/ is tracked returns the warning; elsewhere it does not', async () => {
    const tracked = fixture(true);
    const r = await applyChoice({ home: tracked.home, repoRoot: tracked.repo, tracked: tracked.tracked }, { mode: 'stealthOn', storeLocation: 'checkout' });
    assert.strictEqual(r.warning, TRACKED_BEADS_WARNING);
    assert.ok(r.message.includes(TRACKED_BEADS_WARNING));
    assert.strictEqual(modeWarning('stealthOff', true), undefined);
    assert.strictEqual(modeWarning('stealthOn', false), undefined);
    const untracked = fixture(false);
    assert.strictEqual((await applyChoice({ home: untracked.home, repoRoot: untracked.repo, tracked: untracked.tracked }, { mode: 'stealthOn' })).warning, undefined);
  });

  test('the page carries the warning text only for a repo that tracks .beads/', () => {
    const tracked = fixture(true);
    const untracked = fixture(false);
    const withIt = renderSetup(setupModel({ home: tracked.home, repoRoot: tracked.repo, tracked: tracked.tracked }), 'n');
    const without = renderSetup(setupModel({ home: untracked.home, repoRoot: untracked.repo, tracked: untracked.tracked }), 'n');
    assert.ok(withIt.includes('already tracks .beads/'));
    assert.ok(!without.includes('Stealth cannot hide files that are committed'));
    assert.match(withIt, /id="warning"[^>]*hidden/, 'hidden until Stealth is selected; the script shows it');
  });
});

suite('Get started walkthrough: three steps, one setup page (bw-zdaz, bw-dfsv.1)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const steps = pkg.contributes.walkthroughs.find((w: { id: string }) => w.id === 'beadweaver.firstRun').steps as Array<{ id: string; title: string; description: string; media: { markdown: string }; completionEvents: string[] }>;

  test('AC1: three steps, in order: set up this repository, open Dispatch, start a bead', () => {
    assert.deepStrictEqual(steps.map((s) => s.title), ['Set up this repository', 'Open the Dispatch cockpit', 'Start a bead']);
    assert.deepStrictEqual(steps.map((s) => s.id), ['beadweaver.firstRun.setup', 'beadweaver.firstRun.dispatch', 'beadweaver.firstRun.sling']);
  });

  test('AC2: the first step opens the setup page and ticks on the recorded-choice context key, not a setting', () => {
    const step = steps[0];
    assert.ok(step.description.includes('[Open Setup](command:beadweaver.chooseSetup)'));
    assert.deepStrictEqual(step.completionEvents, ['onContext:beadweaver.modeChosen']);
    assert.ok(pkg.contributes.commands.some((c: { command: string }) => c.command === 'beadweaver.chooseSetup'));
  });

  test('AC2: the walkthrough never asks a setting itself: no step runs Select Bead Repository or Set Target Branch', () => {
    for (const s of steps) {
      assert.ok(!s.description.includes('command:beadweaver.selectRepository'), s.id);
      assert.ok(!s.description.includes('command:beadweaver.setTargetBranch'), s.id);
    }
  });

  test('AC3: the first step defines a bead in at most 60 words and leaves the mode comparison to the setup page', () => {
    const md = fs.readFileSync(path.join(ROOT, steps[0].media.markdown), 'utf8');
    assert.match(md, /\bbead\b/i);
    assert.ok(md.split(/\s+/).filter(Boolean).length <= 60, 'at most 60 words');
    assert.ok(!md.includes('A teammate would see'));
    assert.ok(!/Stealth/.test(md), 'the Shared and Stealth comparison is the setup page’s');
  });

  test('every step’s media file exists, and the three retired step files are gone', () => {
    for (const s of steps) assert.ok(fs.existsSync(path.join(ROOT, s.media.markdown)), s.media.markdown);
    for (const gone of ['repository.md', 'mode.md', 'target.md']) assert.ok(!fs.existsSync(path.join(ROOT, 'media', 'walkthrough', gone)), gone);
  });

  test('the setup page still renders the comparison from MODE_OPTIONS', () => {
    const f = fixture(false);
    const page = renderSetup(setupModel({ home: f.home, repoRoot: f.repo, tracked: f.tracked }), 'n');
    for (const o of MODE_OPTIONS) {
      for (const line of [o.summary, ...o.forYou, ...o.teammateSees]) assert.ok(page.includes(line), `page has: ${line}`);
    }
  });
});

suite('bead store purpose, backup and two computers (bw-tunt)', () => {
  test('the page says what the store is for, where a backup goes, how to move it, and that multi-person use is untested', () => {
    const f = fixture(false);
    const html = renderSetup(setupModel({ home: f.home, repoRoot: f.repo, tracked: f.tracked }), 'n');
    assert.match(html, /turn ideas into working code/);
    assert.match(html, /one backup destination of its own, never shared/);
    assert.match(html, /back up on the first computer|back up on the first and restore on the second/);
    assert.match(html, /never been tested/);
  });
});

suite('stealth store choice (bw-dfsv.2)', () => {
  test('the page offers both locations, and the in-checkout text names git clean -fdx', () => {
    const f = fixture(false);
    const html = renderSetup(setupModel({ home: f.home, repoRoot: f.repo, tracked: f.tracked }), 'n');
    assert.match(html, /name="store" value="checkout"(?![^>]*disabled)/);
    assert.match(html, /name="store" value="home"(?![^>]*disabled)/);
    assert.ok(STORE_OPTIONS.every((o) => o.available));
    assert.match(STORE_OPTIONS.find((o) => o.location === 'checkout')!.detail, /git clean -fdx/);
    assert.match(STORE_OPTIONS.find((o) => o.location === 'home')!.detail, /~\/\.beadweaver\/stores\//);
  });

  test('choosing the home location records it, and BEADS_DIR then names the store under that home', async () => {
    const f = fixture(false);
    assert.deepStrictEqual(storeEnv(f.home, f.repo), {}, 'unset: the checkout store, no env');
    const r = await applyChoice({ home: f.home, repoRoot: f.repo, tracked: f.tracked }, { type: 'choose', mode: 'stealthOn', storeLocation: 'home' });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(repoMode(f.home, f.repo), { mode: 'stealthOn', recorded: true, storeLocation: 'home' });
    assert.strictEqual(setupModel({ home: f.home, repoRoot: f.repo, tracked: f.tracked }).storeLocation, 'home');
    assert.strictEqual(outsideStoreDir(f.home, f.repo), path.join(f.home, 'stores', projectName(f.repo), '.beads'));
    assert.deepStrictEqual(storeEnv(f.home, f.repo), { BEADS_DIR: outsideStoreDir(f.home, f.repo) });
    await applyChoice({ home: f.home, repoRoot: f.repo, tracked: f.tracked }, { mode: 'stealthOn', storeLocation: 'checkout' });
    assert.deepStrictEqual(storeEnv(f.home, f.repo), {}, 'the checkout choice has no env');
  });
});

suite('target branch in onboarding and settings (bw-rjqy)', () => {
  // The unit tier starts no process, so git is faked here: a repo whose branches are `main` and `feature/report`. The real
  // git check (branches that exist, invalid names, nothing written on a refusal) is the integration test's AC9.
  const gitFixture = fixture.bind(undefined, false);
  const BRANCHES = ['main', 'feature/report'];
  const deps = (f: { home: string; repo: string; tracked: () => boolean }) => ({
    home: f.home,
    repoRoot: f.repo,
    tracked: f.tracked,
    defaultBranch: () => 'main',
    branches: () => BRANCHES,
    setTarget: (branch: string) => {
      const name = branch.trim();
      if (name !== '' && !BRANCHES.includes(name)) {
        return { ok: false, message: `The branch "${name}" does not exist locally or on origin.` };
      }
      writeProjectTargetBranch(f.home, projectName(f.repo), name);
      return { ok: true, message: name === '' ? 'Beads land on the default branch (main).' : `Beads land on ${name} instead of the default branch (main).` };
    },
  });
  const settingsOf = (f: { home: string; repo: string }) => JSON.parse(fs.readFileSync(projectSettingsPath(f.home, projectName(f.repo)), 'utf8'));

  test('the page offers a target branch field, empty with none recorded, naming the default branch', () => {
    const f = gitFixture();
    const m = setupModel(deps(f));
    assert.strictEqual(m.targetBranch, '');
    assert.strictEqual(m.defaultBranch, 'main');
    const html = renderSetup(m, 'n');
    assert.match(html, /id="target" list="target-list" value="" placeholder="main"/);
    assert.match(html, /the default branch \(main\)/);
    assert.match(html, /targetBranch: document\.getElementById\('target'\)\.value/, 'Save sends the field');
  });

  test('the page suggests the local branches in the one target field (bw-bafa), with the recorded target as its value', async () => {
    const f = gitFixture();
    const html = renderSetup(setupModel(deps(f)), 'n');
    assert.match(html, /<datalist id="target-list"><option value="main"><option value="feature\/report"><\/datalist>/);
    await applyChoice(deps(f), { mode: 'stealthOff', targetBranch: 'feature/report' });
    assert.match(renderSetup(setupModel(deps(f)), 'n'), /id="target" list="target-list" value="feature\/report"/);
  });

  test('with no branches to suggest (no git, a new repo) the page still offers the field and an empty datalist', () => {
    const f = gitFixture();
    const html = renderSetup(setupModel({ home: f.home, repoRoot: f.repo, tracked: f.tracked }), 'n');
    assert.match(html, /<datalist id="target-list"><\/datalist>/);
    assert.match(html, /id="target" list="target-list" value=""/);
  });

  test('saving the choice with a target records both, and the page shows the target the next time it opens', async () => {
    const f = gitFixture();
    const r = await applyChoice(deps(f), { type: 'choose', mode: 'stealthOff', targetBranch: 'feature/report' });
    assert.strictEqual(r.ok, true, r.message);
    assert.match(r.message, /Beads land on feature\/report instead of the default branch \(main\)/);
    assert.deepStrictEqual(settingsOf(f), { mode: 'stealthOff', targetBranch: 'feature/report' });
    const m = setupModel(deps(f));
    assert.strictEqual(m.targetBranch, 'feature/report');
    assert.match(renderSetup(m, 'n'), /id="target" list="target-list" value="feature\/report"/);
  });

  test('reopening the page and clearing the field returns beads to the default branch, keeping the other settings', async () => {
    const f = gitFixture();
    await applyChoice(deps(f), { mode: 'stealthOn', storeLocation: 'home', targetBranch: 'feature/report' });
    const r = await applyChoice(deps(f), { mode: 'stealthOn', storeLocation: 'home', targetBranch: '' });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(settingsOf(f), { mode: 'stealthOn', storeLocation: 'home' });
  });

  test('a branch that does not exist refuses the whole save: neither the mode nor the target is written', async () => {
    const f = gitFixture();
    const r = await applyChoice(deps(f), { mode: 'stealthOn', storeLocation: 'checkout', targetBranch: 'nope/branch' });
    assert.strictEqual(r.ok, false);
    assert.match(r.message, /"nope\/branch" does not exist locally or on origin/);
    assert.strictEqual(fs.existsSync(projectSettingsPath(f.home, projectName(f.repo))), false);
    assert.strictEqual(repoMode(f.home, f.repo).recorded, false);
  });

  test('a message without the field leaves a recorded target alone', async () => {
    const f = gitFixture();
    await applyChoice(deps(f), { mode: 'stealthOff', targetBranch: 'feature/report' });
    await applyChoice(deps(f), { mode: 'stealthOn', storeLocation: 'checkout' });
    assert.strictEqual(settingsOf(f).targetBranch, 'feature/report');
  });

  test('the Set Target Branch command is still contributed (the setup page uses it); no walkthrough step is its own', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.ok(pkg.contributes.commands.some((c: { command: string }) => c.command === 'beadweaver.setTargetBranch'));
    const ids: string[] = pkg.contributes.walkthroughs[0].steps.map((s: { id: string }) => s.id);
    assert.ok(!ids.includes('beadweaver.firstRun.target'));
  });
});
