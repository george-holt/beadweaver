#!/usr/bin/env node
'use strict';

/*
 * The demo of reviewing a UI change by watching it (bw-czcn.9), from the user's side.
 *
 *   npm run demo:watch-at-merge     (compiles first)
 *
 * 1. Records a real UI bead with the command a session uses (scripts/demo/record.js, `npm run demo:record`): bw-fmty,
 *    the narrow epic lane fix, in a throwaway clone of this repo whose HEAD is that fix and whose main is the commit
 *    before it, so the before recording shows the bug.
 * 2. Opens a fresh, isolated bw-demo in an ordinary VS Code window (not an extension test, which refuses the Merge
 *    dialogs), brings a bead to Ready to merge with a scripted session, and gives it that recording.
 * 3. Drives the window over DevTools as the user would, from the Merge… action in the sidebar to the merge: plays a
 *    criterion, marks one Looks right and one Not right, answers Merge's question about the unwatched one, then merges.
 *
 * Writes walkthrough.md, screenshots/, recording.mp4 and recording.srt to this bead's media folder (never committed),
 * with the walkthrough also as recording/after.mp4 so the decision page plays it. Needs ffmpeg. Nothing it touches is
 * the live store, the user's repo or ~/.claude.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createDemoRun, ensureVSCode } = require('../demo-workspace.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { BD } = require('../seed-bw-demo.js');
const drive = require('../hermetic-run/drive.js');
const { acknowledgeDispatchPolicy } = require('../hermetic-run/run.js');
const { findTool, recordFrames } = require('./recorder.js');
const { writeFrames } = require('./record.js');
const { ensureMediaDir } = require('./media-dir.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD = 'bw-czcn.9';
const FIX = 'bw-fmty';
const FIX_COMMIT = 'bb431f8a8c9b3ee4aef2221b2002a0850ed032d5';
const ID = 'demo-lane';
const FPS = 10;
const CRITERIA = [
  'The cause is written down.',
  "[review] In a lane one card wide, the epic's title can be read in the header.",
  'What does not fit in a narrow header is shortened or left out by a written rule.',
  '[review] A wide lane header looks as it did.',
];
const LOOK_FOR = {
  2: "Before: the narrow lane's header has no title. After: the shortened title is there.",
  4: 'The same header before and after.',
};
const NOTE = 'The count seems to have moved';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function run(cwd, cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed in ${cwd}: ${`${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim().slice(-3000)}`);
  return (r.stdout ?? '').trim();
}
const git = (cwd, ...args) => run(cwd, 'git', args);

// ------------------------------------------------------------------------------------------------- 1. the recording

/** Records bw-fmty into `keep` (a folder: after.mp4, before.mp4, chapters.json), in a clone that is removed again. */
function recordTheFix(keep) {
  const scratch = tempWorkspace('bw-watch-clone-');
  const clone = path.join(scratch, 'repo');
  const link = path.join(clone, 'node_modules');
  try {
    git(ROOT, 'clone', '-q', '--no-checkout', ROOT, clone);
    git(clone, 'remote', 'remove', 'origin'); // its HEAD already holds the fix, so it would pass for the starting commit
    git(clone, 'checkout', '-q', '-B', `bead/${FIX}`, FIX_COMMIT);
    git(clone, 'branch', '-f', 'main', `${FIX_COMMIT}~1`);
    let modules = ROOT;
    while (!fs.existsSync(path.join(modules, 'node_modules'))) modules = path.dirname(modules);
    fs.symlinkSync(path.join(modules, 'node_modules'), link, 'junction');
    console.log(`building ${FIX} at ${FIX_COMMIT.slice(0, 9)}`);
    run(clone, 'npm run compile', [], { shell: true });
    const script = path.join(__dirname, 'watch-at-merge', 'fmty-recording.js');
    run(clone, process.execPath, [path.join(__dirname, 'record.js'), FIX, script], { stdio: 'inherit', timeout: 15 * 60_000 });
    fs.cpSync(path.join(clone, '.beads', 'bw-media', FIX, 'recording'), keep, { recursive: true });
  } finally {
    // The link to the packages goes first, by itself: removing the folder must not follow it.
    if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(link);
    removeTempWorkspace(scratch);
  }
  return JSON.parse(fs.readFileSync(path.join(keep, 'chapters.json'), 'utf8'));
}

// ------------------------------------------------------------------------------------------------- 2. the bead

/** Creates the bead, slings it in the window that is open, and waits for Ready to merge; then gives it the recording. */
async function readyToMerge(demo, env, recording, u) {
  run(demo, BD, [
    'create', '--id', ID, '--title', "In a narrow epic lane the header loses the epic's title",
    '--description', 'The epic header of a one-card lane in the Dispatch graph loses its title.',
    '--acceptance', CRITERIA.map((c, i) => `${i + 1}. ${c}`).join('\n'), '-t', 'task', '-p', '0', '--silent',
  ], { env });
  let reply;
  const slung = drive.slingThroughPipe(demo, ID).then((r) => { reply = r; });
  slung.catch(() => undefined); // awaited below
  // The first start in a folder asks the user to trust it, recorded in this run's own Claude config (CLAUDE_CONFIG_DIR).
  await drive.waitFor('the start to be answered', 110_000, async () => {
    if ((await u.dialog()).includes('does not trust this folder')) {
      await u.mouse(`[...document.querySelectorAll('.monaco-dialog-box .monaco-button')].find((b) => b.innerText.trim() === 'Trust this folder')`, 'Trust this folder', true);
    }
    return reply ? true : undefined;
  });
  await slung;
  assert.notEqual(reply.status, 'refused', `Sling refused: ${reply.message}`);
  await drive.waitFor(`${ID} to reach Ready to merge`, 5 * 60_000, async () =>
    (drive.showBeadIn(demo, env, ID).labels ?? []).includes('dispatch-needs-merge') ? true : undefined);
  const media = path.join(demo, '.beads', 'bw-media', ID, 'recording');
  fs.cpSync(recording, media, { recursive: true });
}

// ------------------------------------------------------------------------------------------------- 3. the window

/** What the user does and sees, over one DevTools connection to the window. */
function user(cdp, keyEvents) {
  /** The webview whose page matches `test` (an expression over `d`, its document). */
  const webview = async (test) => {
    for (const s of await cdp.webviews()) {
      try {
        if (await s.evaluate(`(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; return !!(d && d.body && (${test})); })()`)) return s;
      } catch {
        // a frame that went away
      }
    }
    return undefined;
  };
  /** Runs `body` (a function body over `d`) on the decision page. */
  const page = async (body) => {
    const s = await webview("d.getElementById('vd-count')");
    assert.ok(s, 'the decision page is not open');
    return s.evaluate(`(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; ${body} })()`);
  };
  const click = (selector) => page(`const e = d.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('no ' + ${JSON.stringify(selector)}); e.click(); return true;`);
  const show = (selector, block = 'center') => page(`d.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: '${block}' }); return true;`);

  /** A real mouse move or click in the workbench on the element `find` (an expression) returns. */
  const mouse = async (find, what, press) => {
    const wb = await cdp.workbench();
    const at = await drive.waitFor(what, 60_000, async () =>
      (await wb.evaluate(`(() => { const e = ${find}; if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { x: r.x + Math.min(r.width / 2, 80), y: r.y + r.height / 2 } : null; })()`)) ?? undefined);
    await wb.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    if (!press) return;
    await wb.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...at });
    await wb.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...at });
  };
  const press = async (name) => {
    const wb = await cdp.workbench();
    for (const ev of keyEvents(name)) await wb.call('Input.dispatchKeyEvent', ev);
  };
  /** The text of the dialog on screen, '' when there is none. */
  const dialog = async () => (await cdp.workbench()).evaluate(`document.querySelector('.monaco-dialog-box')?.innerText ?? ''`);
  return { page, click, show, mouse, press, dialog, webview };
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  // The demo's bd and extension must find the demo's own store, never one this shell points at.
  delete process.env.BEADS_DIR;
  delete process.env.BEADS_DB;
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) throw new Error('ffmpeg is needed to record, and it was not found');
  const out = ensureMediaDir(BEAD);
  // `--reuse-recording` skips step 1 and reviews the recording an earlier run left, which saves four minutes.
  const reuse = process.argv.includes('--reuse-recording');
  for (const name of ['screenshots', 'recording', ...(reuse ? [] : [`${FIX}-recording`]), 'walkthrough.md', 'recording.mp4', 'recording.srt', 'failure.png']) {
    fs.rmSync(path.join(out, name), { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  const kept = path.join(out, `${FIX}-recording`);
  const recorded = reuse ? JSON.parse(fs.readFileSync(path.join(kept, 'chapters.json'), 'utf8')) : recordTheFix(kept);
  assert.deepEqual(recorded.chapters.map((c) => [c.criterion, c.before]), [[2, true], [4, true]], 'both criteria are recorded before and after');

  const workspace = await createDemoRun({ label: 'demo:watch-at-merge' });
  const scratch = tempWorkspace('bw-watch-at-merge-');
  const frames = path.join(scratch, 'frames');
  fs.mkdirSync(frames);
  const demo = workspace.demo;
  // A stand-in `claude` first on PATH (fake-claude.js, which runs fake-session.js), so no real session ever starts.
  const shim = path.join(scratch, 'bin');
  fs.mkdirSync(shim);
  const fakeClaude = path.join(__dirname, 'fake-claude.js');
  if (process.platform === 'win32') fs.writeFileSync(path.join(shim, 'claude.cmd'), `@echo off\r\nnode "${fakeClaude}" %*\r\n`);
  else fs.writeFileSync(path.join(shim, 'claude'), `#!/bin/sh\nexec node "${fakeClaude}" "$@"\n`, { mode: 0o755 });
  process.env.PATH = shim + path.delimiter + process.env.PATH;
  const env = {
    ...process.env,
    BEADWEAVER_HOME: path.join(scratch, 'home'),
    CLAUDE_CONFIG_DIR: path.join(scratch, 'claude'),
    BW_FAKE_SUMMARY: "The epic header of a one-card lane now keeps the epic's title: the legend is dropped first, then the bar narrows.",
    BW_FAKE_EVIDENCE: JSON.stringify({ [ID]: { criteria: Object.fromEntries(Object.entries(LOOK_FOR).map(([n, review]) => [n, { evidence: 'Recorded before and after.', review }])) } }),
  };
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  fs.mkdirSync(path.join(workspace.profile, 'User'), { recursive: true });
  // The commands verify reruns are the project's own settings, under BEADWEAVER_HOME, never a VS Code setting.
  const projects = require(path.join(ROOT, 'out', 'settings', 'projectSettings.js'));
  const projectFile = projects.projectSettingsPath(env.BEADWEAVER_HOME, projects.projectName(demo));
  fs.mkdirSync(path.dirname(projectFile), { recursive: true });
  fs.writeFileSync(projectFile, JSON.stringify({ gateCommands: ['python -m pytest -q'] }, null, 2));
  fs.writeFileSync(path.join(workspace.profile, 'User', 'settings.json'), JSON.stringify({
    'terminal.integrated.defaultProfile.windows': 'PowerShell',
    'beadweaver.dispatch.allowAgentSling': true,
    'workbench.colorTheme': 'Default Dark Modern',
    'security.workspace.trust.enabled': false,
    'workbench.startupEditor': 'none',
    'workbench.welcomePage.walkthroughs.openOnInstall': false,
    'workbench.secondarySideBar.defaultVisibility': 'hidden',
    'window.zoomLevel': 0,
    'window.dialogStyle': 'custom',
    'update.mode': 'none',
  }, null, 2));
  assert.ok(acknowledgeDispatchPolicy(workspace.profile), 'this Node has no node:sqlite to acknowledge the first-session disclosure');
  fs.appendFileSync(path.join(demo, '.git', 'info', 'exclude'), '\n.beads/bw-media/\n');

  const { Cdp } = require(path.join(ROOT, 'out', 'test', 'demo', 'cdp.js'));
  const { keyEvents } = require('../ui-review/window.js');
  const window = spawn(await ensureVSCode(), [
    demo, `--extensionDevelopmentPath=${ROOT}`, `--user-data-dir=${workspace.profile}`, `--extensions-dir=${path.join(scratch, 'extensions')}`,
    `--remote-debugging-port=${workspace.port}`, '--disable-workspace-trust', '--new-window', '--skip-welcome', '--skip-release-notes',
  ], { env, stdio: 'ignore' });
  let cdp;
  const shots = [];
  const steps = [];
  let filming = false;
  let camera;
  let startedAt;
  let endedAt;
  const now = () => (Date.now() - startedAt) / 1000;
  try {
    cdp = new Cdp(workspace.port);
    const wb = await drive.waitFor('the window', 90_000, async () => cdp.workbench().catch(() => undefined));
    // Wide enough that the two recordings fit side by side at the size they were recorded.
    const width = Math.max(1920, Math.ceil((2 * recorded.width + 200) / 2) * 2);
    const height = Math.max(1200, Math.ceil((recorded.height + 480) / 2) * 2);
    await wb.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const u = user(cdp, keyEvents);
    await u.mouse(`document.querySelector('.activitybar [aria-label^="Beadweaver"]')`, 'the Beadweaver icon', true);
    await readyToMerge(demo, env, kept, u);
    // Starting the session may have moved the window on: close the welcome tabs and show Beadweaver's own sidebar.
    await u.press('Control+k');
    await u.press('Control+w');
    await sleep(1000);
    const icon = `document.querySelector('.activitybar [aria-label^="Beadweaver"]')`;
    if (!(await (await cdp.workbench()).evaluate(`${icon}.closest('.action-item').classList.contains('checked')`))) await u.mouse(icon, 'the Beadweaver icon', true);
    await (await cdp.workbench()).evaluate(`document.querySelectorAll('.codicon-notifications-clear-all, .codicon-notifications-clear').forEach((e) => e.click())`);

    const shot = async () => Buffer.from((await (await cdp.workbench()).call('Page.captureScreenshot', { format: 'png' }, 30_000)).data, 'base64');
    /** Names a moment: a screenshot, a paragraph of the walkthrough and a caption from now until the next one. */
    const step = async (title, name, body) => {
      await sleep(1200);
      fs.writeFileSync(path.join(out, 'screenshots', `${name}.png`), await shot());
      steps.push({ title, name, body, at: now() });
      console.log(`step: ${title}`);
      await sleep(2500);
    };

    const listRow = (test) => `[...document.querySelectorAll('.sidebar .monaco-list-row')].find((r) => ${test})`;
    // The bead's row in Active Beads, not the row of its checks under Checks.
    const row = listRow(`r.innerText.includes(${JSON.stringify(ID)}) && !r.innerText.includes('Build and tests')`);
    const group = listRow(`r.innerText.startsWith('Needs the user')`);
    // The tree can redraw as the start settles, swallowing a click: click until the bead's row shows.
    await drive.waitFor('the Needs the user group to open', 60_000, async () => {
      const wb = await cdp.workbench();
      if (await wb.evaluate(`!!${row}`)) return true;
      await u.mouse(group, 'the Needs the user group', true);
      await sleep(2000);
      return undefined;
    });
    await u.mouse(row, `the row of ${ID}`, false);

    startedAt = Date.now();
    filming = true;
    camera = (async () => {
      while (filming) {
        const at = Date.now();
        try {
          shots.push({ at, png: await shot() });
        } catch {
          // the window is busy: the last picture stays
        }
        await sleep(Math.max(0, 1000 / FPS - (Date.now() - at)));
      }
    })();

    await u.mouse(row, `the row of ${ID}`, false);
    await step('A UI change is ready to merge', '01-ready', `\`${ID}\` is under **Needs the user**. It changes what the user sees, and its session recorded it. The user presses **Merge…** on the row.`);
    // A tree row draws its actions only under the pointer, which a window without focus can miss: press the action itself.
    await (await cdp.workbench()).evaluate(`(${row}).querySelector('[aria-label="Beadweaver: Merge…"]').click()`);
    await drive.waitFor('the decision page', 90_000, async () => (await u.webview("d.querySelector('#vd-count') && d.querySelector('.rv-pane video')")) ?? undefined);
    await u.press('Control+b'); // the sidebar closes, so the page has the window
    await sleep(2500);

    const label = () => u.page(`return d.querySelector('.rv-label').textContent;`);
    assert.equal(await label(), 'Shown at the size it was recorded, side by side');
    await u.show('.review-block', 'start');
    await step('The page opens on the recording', '02-page', `The decision page opens **For review** with the recording before the change and after it, side by side at the size they were recorded (${recorded.width}×${recorded.height}).`);

    const seen = (chapter) => u.page(`return [...d.querySelectorAll('.rv-item[data-chapter="${chapter}"] .seen')].map((m) => m.textContent);`);
    const paused = () => u.page(`return [...d.querySelectorAll('.rv-pane video')].pop().paused;`);
    const playToEnd = async (chapter, during) => {
      await u.click(`.rv-play[data-chapter="${chapter}"]`);
      await sleep(3000);
      if (during) await during();
      await drive.waitFor(`clip ${chapter} to be seen`, 120_000, async () => {
        if ((await seen(chapter)).every((m) => m.startsWith('✓'))) return true;
        assert.ok(!(await paused()), `clip ${chapter} stopped before its end: was the page drawn again?`);
        return undefined;
      });
      if (!(await paused())) await u.click('.rv-toggle');
    };

    await playToEnd(0, () => step('Criterion 2 plays in both recordings', '03-playing', "Before, the narrow lane's header has lost the epic's title. After, the title is there. Both play in step."));
    assert.deepEqual(await seen(0), ['✓ before seen', '✓ after seen']);

    await u.click('#vd-okb-2');
    await u.show('#vd-okb-2');
    assert.equal(await u.page(`return d.querySelector('#vd-okb-2').getAttribute('aria-pressed');`), 'true');
    await step('Looks right', '04-looks-right', 'The user marks criterion 2 **Looks right**. It shows as seen in both recordings.');

    await u.show('.review-block', 'start');
    await u.click('.rv-play[data-chapter="1"]');
    await sleep(1800);
    await u.click('#vd-badb-4');
    await u.page(`const n = d.querySelector('#vnote-4'); n.focus(); n.value = ${JSON.stringify(NOTE)}; n.dispatchEvent(new d.defaultView.Event('input', { bubbles: true })); return true;`);
    const pinned = await u.page(`return { flag: d.querySelector('#vd-flag-4').textContent, reason: d.querySelector('#reason').value, paused: [...d.querySelectorAll('.rv-pane video')].pop().paused };`);
    assert.match(pinned.flag, /^At \d:\d\d, after$/);
    assert.equal(pinned.paused, true);
    assert.equal(pinned.reason.trim(), `#4 (${pinned.flag}): ${NOTE}`);
    await u.show('#vd-badb-4');
    await step('Not right, pinned to a moment', '05-not-right', `Part way into criterion 4 something looks off. **Not right** pauses the recording and pins the note to the moment (“${pinned.flag}”).`);
    await u.show('#vd-count');
    await step('The note starts the reject reason', '06-reason', 'The note has become the reject reason, and **Reject** is now the main button.');

    await u.click('#vd-okb-4'); // on second thoughts
    await u.show('#btn-merge');
    await step('Second thoughts, then Merge', '07-merge', 'The user decides it was fine after all, marks it **Looks right** and presses **Merge** without having watched the rest of the clip.');
    await u.click('#btn-merge');
    const asked = await drive.waitFor('Merge to ask', 60_000, async () => (await u.dialog()) || undefined);
    assert.match(asked, /1 of 2 recorded criteria not watched to the end\. Merge anyway\?/);
    await step('Merge asks about the unwatched criterion', '08-asks', 'Merge asks first: one of the two recorded criteria has not been watched to the end. The user cancels and watches it.');
    await (await cdp.workbench()).evaluate(`[...document.querySelectorAll('.monaco-dialog-box .monaco-button')].find((b) => b.innerText.trim() === 'Cancel').click()`);
    await drive.waitFor('the dialog to close', 30_000, async () => ((await u.dialog()) === '' ? true : undefined));
    assert.ok(!drive.showBeadIn(demo, env, ID).metadata?.review_approval, 'Cancel records nothing');

    await u.show('.review-block', 'start');
    await playToEnd(1);
    await u.show('#vd-okb-4');
    await step('Criterion 4, watched to the end', '09-wide', 'The wide lane, before and after: nothing moved. It shows as seen in both recordings.');
    await u.show('#btn-merge');
    await step('Both watched, both Looks right', '10-ready', 'Every recorded criterion is seen and marked. The user presses **Merge**.');
    await u.click('#btn-merge');
    await drive.waitFor(`${ID} to be merged and closed`, 5 * 60_000, async () => {
      assert.equal(await u.dialog(), '', 'Merge asks nothing once everything is watched and marked');
      return drive.showBeadIn(demo, env, ID).status === 'closed' ? true : undefined;
    });
    const merged = drive.showBeadIn(demo, env, ID);
    const approval = JSON.parse(merged.metadata.review_approval);
    assert.deepEqual(approval.criteria, [2, 4]);
    assert.ok(!merged.metadata.merge_unwatched, 'nothing was merged unwatched');
    await u.press('Control+b');
    await step('Merged', '11-merged', `The merge queue merged and closed \`${ID}\`. The bead records the approval of criteria 2 and 4.`);
    steps.push({ readback: JSON.stringify({ status: merged.status, review_approval: approval, merge_unwatched: merged.metadata.merge_unwatched ?? null }, null, 2) });

    endedAt = Date.now();
    filming = false;
    await camera;
  } catch (e) {
    filming = false;
    await camera;
    try {
      fs.writeFileSync(path.join(out, 'failure.png'), Buffer.from((await (await cdp.workbench()).call('Page.captureScreenshot', { format: 'png' }, 30_000)).data, 'base64'));
    } catch {
      // best effort
    }
    throw e;
  } finally {
    cdp?.close();
    drive.stopTree(window);
    await sleep(3000);
    workspace.cleanup();
    removeTempWorkspaceQuietly(scratch, frames, shots.length === 0);
  }

  writeWalkthrough(out, scratch, frames, shots, endedAt, steps.slice(0, -1), steps.at(-1).readback, recorded);
  removeTempWorkspaceQuietly(scratch, frames, true);
  console.log(`Watch-at-merge demo written to ${out}`);
}

/** The scratch folder holds the window's profile and the frames; it goes once the recording has been made from them. */
function removeTempWorkspaceQuietly(scratch, frames, all) {
  if (!all) return;
  try {
    removeTempWorkspace(scratch);
  } catch (e) {
    console.error(`left ${scratch} behind: ${e.message}`);
  }
}

function writeWalkthrough(out, scratch, frames, shots, endedAt, steps, readback, recorded) {
  fs.mkdirSync(frames, { recursive: true });
  const count = writeFrames(frames, 0, shots, endedAt);
  const duration = count / FPS;
  const captions = steps.map((s, i) => ({ text: s.title, check: 'ok', start: s.at, end: steps[i + 1]?.at ?? duration }));
  recordFrames({ framesDir: frames, outDir: out, fps: FPS, captions });
  // The same recording as this bead's own, so its decision page plays it beside its [review] criterion.
  const media = path.join(out, 'recording');
  fs.mkdirSync(media, { recursive: true });
  fs.copyFileSync(path.join(out, 'recording.mp4'), path.join(media, 'after.mp4'));
  const png = shots[0].png;
  fs.writeFileSync(path.join(media, 'chapters.json'), `${JSON.stringify({ width: png.readUInt32BE(16), height: png.readUInt32BE(20), chapters: [{ criterion: 2, start: 0, end: duration, before: false }] }, null, 2)}\n`);

  const md = [
    '# Review a UI change at Merge by watching it',
    '',
    `Made by \`npm run demo:watch-at-merge\` on ${new Date().toISOString().slice(0, 10)}. Recording: [recording.mp4](recording.mp4) (${Math.round(duration)} s; open it in VLC for the step captions).`,
    '',
    '## What is real here',
    '',
    `- **The before and after recording** was made by \`demo:record\` from a real fix in this repo, ${FIX} (commit ${FIX_COMMIT.slice(0, 9)}), and from the commit before it. ${recorded.width}×${recorded.height}, in [${FIX}-recording/](${FIX}-recording/).`,
    '- **The window** is an ordinary VS Code with this extension, on a throwaway workspace: the decision page, Merge, its dialog and the merge queue are the product.',
    `- **The session is scripted.** \`${ID}\` is a stand-in bead with criteria reworded from ${FIX}'s to match what the recording shows; \`scripts/demo/fake-session.js\` hands it off with a placeholder commit, and the run gives it the recording.`,
    '',
  ];
  steps.forEach((s, i) => md.push(`## ${i + 1}. ${s.title}`, '', s.body, '', `![${s.title}](screenshots/${s.name}.png)`, ''));
  md.push('## What the bead records', '', '```json', readback, '```', '');
  fs.writeFileSync(path.join(out, 'walkthrough.md'), md.join('\n'));
}

if (require.main === module) {
  main().then(
    () => process.exit(0),
    (e) => {
      console.error('Watch-at-merge demo failed:', e);
      process.exit(1);
    },
  );
}
