/**
 * The "promote, the gap and a rollback, from the user point of view" demo (bw-jhhv.5), driven by
 * scripts/demo/run-promote-demo.js via vscode-extension-tester against a real VS Code Extension
 * Development Host window, opened on a throwaway fixture repo the runner staged (a fixture
 * package.json whose compile/test/package scripts are instant stand-ins, `origin/main` pointing at
 * its tip -- no real remote -- and a fixture `BEADWEAVER_HOME`; never a real repo or ~/.beadweaver,
 * per docs/testing.md and docs/decisions.md "Tool and workpiece").
 *
 * Four steps, each a real `node scripts/promote/promote.js` call followed by a window reload (the
 * cockpit's tool-version gap is read once at activation and on a 5-minute poll, src/extension.ts,
 * never live) and a screenshot of the status bar: promote the fixture's first commit (up to date),
 * watch the gap open as two more commits land on origin/main (one under kit/, a guardrail commit),
 * promote again to catch up, then roll back -- the gap reappears exactly as it was.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { VSBrowser, Workbench, StatusBar, Key } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/promote');
const DEMO = process.env.BW_DEMO_PATH ?? '';
const PROMOTE_JS = process.env.BW_PROMOTE_JS ?? '';
const HOME = process.env.BW_PROMOTE_HOME ?? '';
const CODE_SHIM = process.env.BW_PROMOTE_CODE_SHIM ?? '';
const CODE_LOG = process.env.BW_PROMOTE_CODE_LOG ?? '';
const EXTENSIONS_DIR = process.env.BW_PROMOTE_EXTENSIONS_DIR ?? '';
const SETTLE = 1000;
const LONG_SETTLE = 3500;

interface Check {
  ok: boolean;
  what: string;
  detail: string;
}
interface Step {
  key: string;
  title: string;
  body: string;
  claim: string;
  startFrame: number;
  endFrame: number;
  shots: string[];
  checks: Check[];
}
const steps: Step[] = [];

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' }).trim();
}

/** The version promoteTo (scripts/promote/lib.js) would build for `sha`: the fixture's MAJOR.MINOR
 * ('0.0', from FIXTURE_PACKAGE_JSON in scripts/demo/run-promote-demo.js) with the patch replaced by
 * `sha`'s rev-list count -- what toolVersionText (src/dispatch/toolVersion.ts) now shows instead of
 * a short sha (bw-tmhq). */
function versionOf(sha: string): string {
  return `0.0.${git(DEMO, 'rev-list', '--count', sha)}`;
}

/** Runs `node scripts/promote/promote.js <args>` against the fixture repo, the stubbed `code` first on PATH, the
 * fixture `BEADWEAVER_HOME` -- never throws (a failing promote is itself worth recording); returns the combined
 * output and exit code. */
function runPromote(args: string[]): { output: string; exit: number } {
  try {
    const output = execFileSync('node', [PROMOTE_JS, ...args], {
      cwd: DEMO,
      encoding: 'utf8',
      env: {
        ...process.env,
        BEADWEAVER_HOME: HOME,
        BEADWEAVER_EXTENSIONS_DIR: EXTENSIONS_DIR,
        PATH: `${CODE_SHIM}${path.delimiter}${process.env.PATH ?? ''}`,
      },
    });
    return { output, exit: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; status?: number; message?: string };
    return { output: `${e.stdout ?? ''}${e.stderr ?? e.message ?? ''}`, exit: e.status ?? 1 };
  }
}

function toolJson(): { commit?: string; previousCommit?: string } {
  try {
    return JSON.parse(fs.readFileSync(path.join(HOME, 'tool.json'), 'utf8'));
  } catch {
    return {};
  }
}

suite('Promote, the gap and a rollback, from the user point of view (bw-jhhv.5)', function () {
  this.timeout(20 * 60_000);
  const driver = () => VSBrowser.instance.driver;
  let current: Step;
  let frameNo = 0;

  function begin(key: string, title: string, body: string, claim: string): void {
    if (current) current.endFrame = frameNo;
    current = { key, title, body, claim, startFrame: frameNo, endFrame: frameNo, shots: [], checks: [] };
    steps.push(current);
  }
  function check(ok: boolean, what: string, detail = ''): void {
    current.checks.push({ ok, what, detail });
    console.log(`  [${ok ? 'ok' : 'FAIL'}] ${current.key}: ${what}${detail ? ` (${detail})` : ''}`);
  }
  async function shot(name: string): Promise<void> {
    await sleep(500);
    const img = await driver().takeScreenshot();
    const file = `screenshots/${String(steps.length).padStart(2, '0')}-${name}.png`;
    fs.writeFileSync(path.join(OUT, file), Buffer.from(img, 'base64'));
    current.shots.push(file);
  }
  /** Holds the current pose, capturing frames at ~2 fps for the recording. */
  async function hold(seconds: number): Promise<void> {
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) {
      const started = Date.now();
      try {
        const img = await driver().takeScreenshot();
        fs.writeFileSync(path.join(OUT, 'frames', `${String(frameNo++).padStart(5, '0')}.png`), Buffer.from(img, 'base64'));
      } catch {
        // a frame missed mid-reload is fine
      }
      await sleep(Math.max(0, 500 - (Date.now() - started)));
    }
  }

  async function command(name: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await new Workbench().executeCommand(name);
        return;
      } catch (err) {
        if (attempt >= 4) throw err;
        await driver().actions().sendKeys(Key.ESCAPE).perform();
        await sleep(SETTLE);
      }
    }
  }

  /** Reloads the window so the extension re-activates (toolVersion is read once at activation, else on a 5-minute
   * poll, src/extension.ts) -- the only way this demo makes a tool.json/git change show up without waiting. */
  async function reload(): Promise<void> {
    await command('Developer: Reload Window');
    await sleep(3000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE + 2000);
    await command('Notifications: Clear All');
    await sleep(SETTLE);
  }

  /** The dispatch status bar item's visible text (src/views/dispatchStatus.ts): the one item carrying "Tool ". */
  async function toolStatusText(): Promise<string> {
    const items = await new StatusBar().getItems();
    for (const item of items) {
      try {
        const text = (await item.getText()).trim();
        if (text.includes('Tool ')) return text;
      } catch {
        // a stale element from a mid-refresh re-render: try the next one
      }
    }
    return '';
  }

  suiteSetup(async () => {
    assert.ok(process.env.BW_DEMO_PATH, 'run through scripts/demo/run-promote-demo.js');
    assert.ok(PROMOTE_JS && HOME && CODE_SHIM, 'BW_PROMOTE_JS/BW_PROMOTE_HOME/BW_PROMOTE_CODE_SHIM set by the runner');
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await command('Notifications: Clear All');
  });

  suiteTeardown(() => {
    if (current) current.endFrame = frameNo;
    fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify({ steps: steps.map((s) => ({ text: s.claim, startFrame: s.startFrame, endFrame: s.endFrame, check: s.checks.every((c) => c.ok) ? 'ok' : 'FAIL' })) }, null, 2));
    const failed = steps.flatMap((s) => s.checks.filter((c) => !c.ok).map((c) => `${s.key}: ${c.what}${c.detail ? ` (${c.detail})` : ''}`));
    fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ steps, failed }, null, 2));
    const lines = [
      '# Demo: promote, the tool-version gap and a rollback',
      '',
      `Generated by \`npm run demo:promote\` on ${new Date().toISOString().slice(0, 10)}, against a throwaway fixture repo and a fixture \`BEADWEAVER_HOME\` (never a real repo or the real \`~/.beadweaver\`; [docs/testing.md](../../testing.md)), in a real VS Code window. Recording: [recording.mp4](recording.mp4).`,
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/): the captions (what each step demonstrates, and its check result) are a subtitle track in the file, and the same text sits next to it as `recording.srt`, which VLC loads on its own. Switch them off and on with **Subtitle > Sub Track** (*Disable*, then a track) or press **V** to cycle the subtitle tracks. See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).',
      '',
      '**What is real, what is stood in.** `node scripts/promote/promote.js` is the real CLI (`npm run promote` from inside a repo); here it runs against a fixture repo whose `compile`/`test`/`package` scripts are instant stand-ins, so no real build happens, and a stubbed `code` on PATH logs the install instead of touching a real VS Code extensions folder. The cockpit -- the status bar item, the git reads, the window reload -- is the real extension in a real window.',
      '',
    ];
    for (const s of steps) {
      lines.push(`## ${s.title}`, '', s.body, '');
      for (const c of s.checks) lines.push(`- **${c.ok ? 'ok' : 'FAIL'}** ${c.what}${c.detail ? ` -- ${c.detail}` : ''}`);
      if (s.checks.length) lines.push('');
      for (const f of s.shots) lines.push(`![${s.title}](${f})`, '');
    }
    lines.push('## Summary', '', failed.length === 0 ? 'Every check held in the live window.' : `${failed.length} check(s) FAILED in the live window:`, '');
    for (const f of failed) lines.push(`- ${f}`);
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n') + '\n');
    if (failed.length) {
      console.log(`DEMO CHECKS FAILED:\n${failed.map((f) => `  - ${f}`).join('\n')}`);
      throw new Error(`${failed.length} check(s) FAILED in the live window:\n  - ${failed.join('\n  - ')}`);
    }
  });

  test('walkthrough', async function () {
    const shaA = git(DEMO, 'rev-parse', 'HEAD');

    // 1 -- promote the fixture's first commit
    begin(
      'promote',
      'Promote: `npm run promote` installs origin/main\'s tip',
      'With no argument, `npm run promote` builds, tests and packages `origin/main`\'s tip in a clean checkout, installs the VSIX, and records the commit in `tool.json`. Here `origin/main` is the fixture\'s only commit, so the tool starts up to date.',
      'bw-jhhv.3: npm run promote installs a tested VSIX built from an origin/main commit.',
    );
    const r1 = runPromote([]);
    check(r1.exit === 0, 'npm run promote exits 0', r1.output.trim().slice(-200));
    check(toolJson().commit === shaA, 'tool.json records the installed commit', JSON.stringify(toolJson()));
    check(fs.existsSync(CODE_LOG) && fs.readFileSync(CODE_LOG, 'utf8').includes('--install-extension'), 'the stubbed code CLI was called to install the VSIX');
    await reload();
    const text1 = await toolStatusText();
    check(text1.includes(`Tool ${versionOf(shaA)} up to date`), 'the status bar shows the tool up to date at the installed version', text1);
    await shot('promote-up-to-date');
    await hold(2.5);

    // 2 -- main moves ahead: the gap opens, one commit touches kit/
    begin(
      'gap',
      'The gap: origin/main moves ahead, one commit under kit/',
      'Two more commits land on `origin/main` without a promote: one under `kit/` (a guardrail path), one elsewhere. The status bar now shows how far behind the installed tool is, and how much of that touches `kit/` or `pack/`.',
      'bw-jhhv.4: the cockpit shows which commit the tool runs and how far main is ahead of it, calling out guardrail-touching commits.',
    );
    fs.mkdirSync(path.join(DEMO, 'kit'), { recursive: true });
    fs.writeFileSync(path.join(DEMO, 'kit', 'placeholder.txt'), 'a guardrail-touching change\n');
    git(DEMO, 'add', 'kit/placeholder.txt');
    git(DEMO, 'commit', '-q', '-m', 'touch kit/ (guardrail commit)');
    fs.appendFileSync(path.join(DEMO, 'README.md'), '\nAnother change, not under kit/ or pack/.\n');
    git(DEMO, 'add', 'README.md');
    git(DEMO, 'commit', '-q', '-m', 'an unrelated change');
    const shaC = git(DEMO, 'rev-parse', 'HEAD');
    git(DEMO, 'update-ref', 'refs/remotes/origin/main', shaC);
    await reload();
    const text2 = await toolStatusText();
    check(text2.includes(`Tool ${versionOf(shaA)}`) && text2.includes('main 2 ahead') && text2.includes('(1 guardrail)'), 'the status bar shows 2 commits ahead, 1 of them a guardrail commit', text2);
    await shot('main-ahead-guardrail');
    await hold(2.5);

    // 3 -- promote again: catches up
    begin(
      'catch-up',
      'Promote again: catches up to the new tip',
      '`npm run promote` with no argument always means `origin/main`\'s current tip, so promoting again installs the two commits that landed, and the previous commit becomes `tool.json`\'s `previousCommit` -- what a rollback would reinstall.',
      'bw-jhhv.3: promoting again installs origin/main\'s new tip and keeps the replaced commit for a rollback.',
    );
    const r2 = runPromote([]);
    check(r2.exit === 0, 'npm run promote exits 0', r2.output.trim().slice(-200));
    check(toolJson().commit === shaC && toolJson().previousCommit === shaA, 'tool.json records the new commit and the one it replaced', JSON.stringify(toolJson()));
    await reload();
    const text3 = await toolStatusText();
    check(text3.includes(`Tool ${versionOf(shaC)} up to date`), 'the status bar shows the tool up to date at the new version', text3);
    await shot('promote-catches-up');
    await hold(2.5);

    // 4 -- roll back: the gap reappears
    begin(
      'rollback',
      'Roll back: the previous commit comes back, and so does the gap',
      '`npm run promote -- --rollback` reinstalls `tool.json`\'s `previousCommit`, swapping it with the current one. The gap to `origin/main` reappears exactly as it was before the second promote.',
      'bw-jhhv.3: npm run promote -- --rollback reinstalls the previously promoted commit.',
    );
    const r3 = runPromote(['--rollback']);
    check(r3.exit === 0, 'npm run promote -- --rollback exits 0', r3.output.trim().slice(-200));
    check(toolJson().commit === shaA && toolJson().previousCommit === shaC, 'tool.json is swapped back: commit and previousCommit traded places', JSON.stringify(toolJson()));
    await reload();
    const text4 = await toolStatusText();
    check(text4.includes(`Tool ${versionOf(shaA)}`) && text4.includes('main 2 ahead') && text4.includes('(1 guardrail)'), 'the gap reappears: 2 ahead, 1 guardrail, same as before the second promote', text4);
    await shot('rollback-gap-returns');
    await hold(2.5);
  });
});
