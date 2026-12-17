'use strict';

// The explainer film's Intent and State take (bw-zdzd.4; draft 1.3's sections 3 and 4, bw-zdzd.9): `--section 2,3` is
// one take whose beats are held for the narration, and its clicks.json must hold one valid entry per scripted click. The
// take starts from an empty store, so the beads appear only on the planning chat's `yes`, as in Dale's section 2 (bw-vjtr).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const s = require('./sections23');
const run = require('./run');

test('--section 2,3 picks the sections 2-3 take and leaves the rest of the arguments for it', () => {
  assert.deepStrictEqual(run.parseSections(['--section', '2,3', '--record', '--out', 'x']), { sections: ['2', '3'], rest: ['--record', '--out', 'x'] });
  assert.throws(() => run.parseSections(['--section', '2']), /2,3/);
  assert.throws(() => run.parseSections(['--section', '4']), /2,3/);
  assert.throws(() => run.parseSections(['--record']), /usage/);
});

test("the spec is drawn larger than the editor's default, in the editor and its preview; the session's terminal keeps its size", () => {
  for (const record of [true, false]) {
    const settings = s.takeSettings({ record });
    assert.ok(settings['editor.fontSize'] >= 20 && settings['markdown.preview.fontSize'] >= 20, JSON.stringify(settings));
    assert.ok(!('terminal.integrated.fontSize' in settings), 'the session\'s text is the right size already');
    assert.strictEqual(settings['terminal.integrated.gpuAcceleration'], 'off');
  }
  assert.strictEqual(s.takeSettings({ record: false })['window.zoomLevel'], -2, 'a dry run zoomed out, as before');
});

test('the take records with the window title bar and the status bar hidden (bw-mxgh)', () => {
  for (const record of [true, false]) {
    const settings = s.takeSettings({ record });
    assert.strictEqual(settings['window.titleBarStyle'], 'native', 'customTitleBarVisibility never did nothing on Windows (take 3)');
    assert.strictEqual(settings['window.menuBarVisibility'], 'toggle');
    // `never` hides the page's own bar that a custom menu style (window.menuStyle, bw-ekvv) would otherwise draw (43 px, in the picture) over the native one.
    assert.strictEqual(settings['window.menuStyle'], 'custom');
    assert.strictEqual(settings['window.customTitleBarVisibility'], 'never');
    assert.strictEqual(settings['workbench.statusBar.visible'], false);
    assert.strictEqual(settings['window.commandCenter'], false);
  }
});

test('the take records no activity bar beside the closed sidebar, and a window shaped to the picture above the caption band (bw-vjme)', () => {
  const { WINDOW_SHAPE, windowSize } = require('./frame');
  for (const record of [true, false]) assert.strictEqual(s.takeSettings({ record })['workbench.activityBar.location'], 'hidden');
  assert.strictEqual(WINDOW_SHAPE.heightPerWidth * 3840, windowSize(3840).height, 'the window is 3840x1776 at 4K, the picture under the strip');
  assert.strictEqual(assertNoSidebar(s), undefined);
});

/** The take's scenario closes the sidebar before its capture and its checkClicks refuses a sidebar target (pointer-targets.js). */
function assertNoSidebar(take) {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bw-clicks-'));
  try {
    const doc = { width: 3840, height: 1776, clicks: [{ t: 1, label: 'Click Active Beads row', rect: { x: 1, y: 1, width: 1, height: 1 } }] };
    fs.writeFileSync(path.join(dir, 'clicks.json'), JSON.stringify(doc));
    assert.throws(() => take.checkClicks(dir, 1), /sidebar|clicks|invalid/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('each beat is held for the script\'s own beat, as the film cuts it: its length and tail (bw-zdzd.7, bw-vbsy.5)', () => {
  const { footageHolds } = require('./assemble');
  const { scriptBeats } = require('./align');
  const holds = s.beatHolds({ estimate: true });
  assert.deepStrictEqual(holds, footageHolds(scriptBeats().beats).sections23);
  assert.deepStrictEqual(Object.keys(holds), ['request', 'questions', 'spec', 'review', 'plan', 'state', 'graph'], 'the spec-driven sequence: State is the bead panel, then the plan drawn');
  for (const [mark, seconds] of Object.entries(holds)) assert.ok(seconds > 0, `${mark} ${seconds}`);
});

test('clicks.json is checked against clicks.js and against the number of scripted clicks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer-clicks-'));
  try {
    const click = (t) => ({ t, rect: { x: 10, y: 20, width: 30, height: 40 }, label: `c${t}` });
    const write = (clicks) => fs.writeFileSync(path.join(dir, 'clicks.json'), JSON.stringify({ version: 1, width: 3840, height: 2088, clicks }));
    // The request, four answers, the preview, the user's line and its save, /plan-epic, yes, the bead panel, Open Dispatch
    // (typed, then picked) and its Dependencies tab (bw-ccnp).
    write(Array.from({ length: s.SCRIPTED_CLICKS }, (_, i) => click(i)));
    assert.strictEqual(s.checkClicks(dir).clicks.length, 20);
    write([click(0)]);
    assert.throws(() => s.checkClicks(dir), /1 clicks, the scenario scripts 20/);
    write([click(2), click(1)]);
    assert.throws(() => s.checkClicks(dir), /time order/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the README piece is the bright rows, on the line and after yes; a take that lost them is refused (bw-gpsr AC1)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer-spot-'));
  try {
    const rows = ['8. README shows every command', '   - [review] someone who has never run it can follow it', '   - install comes first, in one command'];
    const write = (doc) => fs.writeFileSync(path.join(dir, 'sections23.json'), JSON.stringify(doc));
    write({ readmeBright: rows, readmeBrightAfterYes: rows });
    assert.deepStrictEqual(s.checkSpotlight(dir).readmeBright, rows);
    write({ readmeBright: rows, readmeBrightAfterYes: ['   - install comes first, in one command'] });
    assert.throws(() => s.checkSpotlight(dir), /readmeBrightAfterYes has no bright row with "README shows every command"/);
    write({ readmeBright: rows });
    assert.throws(() => s.checkSpotlight(dir), /no readmeBrightAfterYes/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every phrase the take acts on is spoken in its beat, in the order the take acts (bw-zdzd.9)', () => {
  const { cueAt } = require('./cues');
  const cues = s.beatCues({ estimate: true });
  assert.deepStrictEqual(Object.keys(s.CUES), Object.keys(s.beatHolds({ estimate: true })));
  for (const [mark, phrases] of Object.entries(s.CUES)) {
    const at = Object.values(phrases).map((p) => cueAt(cues[mark], p));
    for (let i = 1; i < at.length; i++) assert.ok(at[i] > at[i - 1], `${mark}: "${Object.values(phrases)[i]}" comes after "${Object.values(phrases)[i - 1]}"`);
  }
});

test('"spec-driven development" is the lower third, shown for four seconds on the words that say it (bw-yhez AC1)', () => {
  const script = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'script.md'), 'utf8');
  assert.strictEqual(s.LOWER_THIRD_TEXT, 'Spec-driven development');
  assert.ok(script.includes(`**${s.LOWER_THIRD_TEXT}**`), 'the script directs it');
  assert.strictEqual(s.LOWER_THIRD_SECONDS, 4);
  assert.match(s.CUES.spec.lower, /^spec-driven development$/i, 'and it lands as the narration says it');
});

test('the take empties the store and has no spec: the session writes the spec and its yes creates the eight-piece epic (bw-yhez AC2, bw-kcmp)', () => {
  assert.deepStrictEqual(s.CHILDREN, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `demo-hello.${n}`));
  assert.strictEqual(s.README_BEAD, 'demo-hello.8');
});

test('the plan beat: /plan-epic, the README piece highlighted, then yes, all in the one beat; no hold on the Blocks lines', () => {
  const { cueAt } = require('./cues');
  assert.deepStrictEqual(Object.keys(s.CUES.plan), ['plan', 'print', 'line', 'yes']);
  const cues = s.beatCues({ estimate: true }).plan;
  const at = (k) => cueAt(cues, s.CUES.plan[k]);
  assert.ok(at('plan') < at('print') && at('print') < at('line') && at('line') < at('yes'), 'in the order the narration says them (bw-zpxm)');
  assert.ok(!('blocks' in s.CUES), 'the Dependencies graph shows what waits on what');
});

test('State is the bead panel on "This is State"; then the plan drawn, its three Ready lit, then its five Blocked', () => {
  const { cueAt } = require('./cues');
  const cues = s.beatCues({ estimate: true });
  assert.deepStrictEqual(Object.keys(s.CUES.state), ['bead', 'dependsOn']);
  assert.match(s.CUES.state.bead, /^This is State$/);
  assert.deepStrictEqual(Object.keys(s.CUES.graph), ['page', 'ready', 'blocked', 'track']);
  assert.ok(cueAt(cues.graph, s.CUES.graph.ready) < cueAt(cues.graph, s.CUES.graph.blocked), 'Ready, then Blocked, as the narration names them');
  assert.ok(cueAt(cues.graph, s.CUES.graph.blocked) < cueAt(cues.graph, s.CUES.graph.track), 'then the paperwork an agent tracks, a card pressed on each (bw-cajp)');
});

test('the request and the questions share the Intent beat: the questions open on "help find gaps", answered from "A little time spent here"', () => {
  const { cueAt } = require('./cues');
  const cues = s.beatCues({ estimate: true });
  assert.strictEqual(s.CUES.questions.askPlatform, 'help find gaps');
  assert.strictEqual(s.CUES.questions.askFeatures, 'A little time spent here');
  // The questions' cues are timed from where their footage starts, half way through the beat: never before it.
  for (const p of Object.values(s.CUES.questions)) assert.ok(cueAt(cues.questions, p) >= 0, p);
});
