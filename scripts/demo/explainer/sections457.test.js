'use strict';

// The explainer film's Boundaries-to-close take (bw-zdzd.5; draft 1.3's sections 5, 6, 7 and 9, bw-zdzd.9):
// `--section 4,5,7` is one take whose beats are held for the narration, whose stand-in sessions keep the asking bead
// Working to the end, and whose clicks.json must hold one valid entry per scripted click.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const s = require('./sections457');
const run = require('./run');
const { misplacedMedia } = require('../../media-rule');

test('the take records no activity bar beside the closed sidebar (bw-vjme)', () => {
  for (const record of [true, false]) assert.strictEqual(s.takeSettings({ record })['workbench.activityBar.location'], 'hidden');
  for (const record of [true, false]) {
    const settings = s.takeSettings({ record });
    assert.strictEqual(settings['window.menuStyle'], 'custom', 'a right-click menu is drawn in the page, so the take can read and click it and the film shows it (bw-ekvv)');
    assert.strictEqual(settings['window.titleBarStyle'], 'native', 'no window title in the picture: the native bar is under the recorded region (bw-dwuv)');
    assert.strictEqual(settings['window.menuBarVisibility'], 'toggle', 'no File, Edit menu (bw-dwuv, bw-eudp: "hidden" left it in the picture)');
    assert.strictEqual(settings['workbench.statusBar.visible'], false, 'no status-bar badge (bw-mxgh)');
  }
  assert.strictEqual(s.takeSettings({ record: true })['terminal.integrated.gpuAcceleration'], 'off', 'the DOM renderer the scenario reads is kept');
});

test('--section 4,5,7 picks the sections 4-5-7 take and leaves the rest of the arguments for it', () => {
  assert.deepStrictEqual(run.parseSections(['--section', '4,5,7', '--record']), { sections: ['4', '5', '7'], rest: ['--record'] });
  assert.deepStrictEqual(run.parseSections(['--section', '2,3']).sections, ['2', '3']);
  assert.throws(() => run.parseSections(['--section', '4']), /4,5,7/);
});

test('each beat is held for the script\'s own beat, as the film cuts it, the trust beat and Awareness among them (bw-zdzd.7, bw-zdzd.9, bw-vbsy.5)', () => {
  const { footageHolds } = require('./assemble');
  const { scriptBeats } = require('./align');
  const holds = s.beatHolds({ estimate: true });
  assert.deepStrictEqual(holds, footageHolds(scriptBeats().beats).sections457);
  for (const [mark, seconds] of Object.entries(holds)) assert.ok(seconds > 0, `${mark} is held for some time`);
  // The close is a blank slide and the title card: the take ends on the decision.
  assert.deepStrictEqual(Object.keys(holds), ['sling', 'parallel', 'trust', 'aware', 'ask', 'verify', 'decide']);
});

test('the take is Sling epic over the eight-piece epic: pieces 1, 2 and 3 start, the other five wait; 3 asks, 1 is merged, 4 starts after it (bw-yhez AC4, bw-kcmp)', () => {
  assert.deepStrictEqual([s.MERGE_BEAD, s.THIRD_ROOT, s.ASK_BEAD, s.BLOCKED_BEAD, s.README_BEAD], ['demo-hello.1', 'demo-hello.2', 'demo-hello.3', 'demo-hello.4', 'demo-hello.8']);
  // Not "Start Next Eligible Bead" twice: one Sling epic, then its preview's Confirm.
  const demo = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'demo', 'explainerSections457.demo.ts'), 'utf8');
  // Not by running the command: the user right-clicks the epic and picks Start Epic… (bw-ddse), so the take never executes it.
  assert.ok(!/executeCommand\('beadweaver\.startEpic'/.test(demo), 'the command is not run: its menu item is picked');
  assert.ok(/rightClickPick\(clicks, epicMore, START_EPIC_ITEM, \{ rightClick: 'Open the epic menu'/.test(demo), 'Sling epic starts from the menu the epic\'s ⋯ opens');
  assert.ok(!/Start Next Eligible Bead/.test(demo.replace(/^\s*\*.*$/gm, '').replace(/^\s*\/\/.*$/gm, '')), 'no slinging twice');
  // The bar is read by group, through the product's own words (stateBarCount.ts), never by a word typed in here (bw-djga).
  assert.match(demo, /stateBarCount\(now, 'ready'\) === 3 && stateBarCount\(now, 'blocked'\) === 5/, 'three Ready (the roots; nothing outside the epic is open, bw-rzbq) and five Blocked before');
  assert.match(demo, /stateBarCount\(b, 'system'\) === 3 && stateBarCount\(b, 'queue'\) === 5 && stateBarCount\(b, 'blocked'\) === 0/, 'three Working and the five that wait Queued, none Blocked, after Sling epic (bw-gzbt)');
  assert.match(demo, /hasLabel\(DEMO, waiting, 'dispatch-queued'\)/, 'the waiting pieces carry dispatch-queued with their blockers open (bw-gzbt)');
  assert.ok(!/Sling twice/.test(demo), 'no title says Sling twice (bw-gzbt)');
});

test('the take has the page draw its context menus, without the title bar that brings, so a menu can be read, clicked and filmed (bw-ddse, bw-ekvv)', () => {
  // A native menu is Windows', outside the page: the take saw no menu in it, though the right-click reached the webview.
  for (const record of [true, false]) {
    const settings = s.takeSettings({ record });
    assert.strictEqual(settings['window.menuStyle'], 'custom');
    assert.strictEqual(settings['window.customTitleBarVisibility'], 'never', 'the custom menu style brings a 43 px title bar of its own');
    assert.strictEqual(settings['window.titleBarStyle'], 'native', 'the native bar stays under the recorded region (bw-dwuv)');
  }
});

test('the launch beat: right-click the epic, the menu on screen, Start Epic… picked, then the list read, the buttons reached, Confirm; the board waits for 3 working (bw-ddse AC1, AC3, bw-tuhx AC1, AC4)', () => {
  const demo = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'demo', 'explainerSections457.demo.ts'), 'utf8');
  const at = (text) => {
    const i = demo.indexOf(text);
    assert.ok(i >= 0, `the take has: ${text}`);
    return i;
  };
  assert.ok(at("clicks.mark('sling')") < at("b.cue('start')"), 'the beat is marked before its first step');
  // The beat opens on the Dependencies graph, with the epic's header drawn, before the capture starts.
  assert.ok(at('the epic header on the Dependencies graph') < at('maybeStartCapture(OUT)'), 'the graph is staged before the capture');
  // The right-click comes first and its menu is asserted to offer Start Epic… before the item is picked.
  // The pointer rests on the epic's ⋯ first; the helper then opens its menu, asserts the item is shown, and picks it.
  assert.ok(at("b.cue('start')") < at("clicks.hover(epicMore, 'Point at the epic menu')"), 'the pointer moves onto the ⋯ on the cue');
  assert.ok(at("clicks.hover(epicMore, 'Point at the epic menu')") < at("rightClickPick(clicks, epicMore, START_EPIC_ITEM, { rightClick: 'Open the epic menu', pick: 'Start Epic…' }"), 'the menu opens after the pointer rested');
  // The preview opens only after the pick, and its list is measured once it is up.
  assert.ok(at("rightClickPick(clicks, epicMore, START_EPIC_ITEM") < at('the Start preview with its text and Confirm'), 'the preview comes after the pick');
  assert.ok(at('the Start preview with its text and Confirm') < at('regions.list = '), 'the list is measured once the preview is up');
  // The page comes to its buttons before Confirm, and the buttons are measured where they rest, for the film's frame.
  assert.ok(at('regions.list = ') < at("b.cue('buttons')"), 'the list is read before the page goes to its buttons');
  assert.ok(at("b.cue('buttons')") < at('regions.buttons = '), 'the buttons are measured once the page has scrolled to them');
  assert.ok(at('regions.buttons = ') < at("b.cue('confirm')"), 'the buttons are in frame before Confirm');
  assert.ok(at("b.cue('confirm')") < at('after the launch\', async'), 'the launch settles after Confirm');
  assert.ok(!/clicks\.paint\('Sling epic: Start preview'|b\.rebase\(\)/.test(demo), 'the beat no longer opens on the preview\'s paint');
  const menu = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'demo', 'contextMenu.ts'), 'utf8');
  assert.ok(menu.indexOf('assert.ok(shown') < menu.indexOf("click(at, 'left')"), 'the item is asserted on screen before it is clicked');
  // The board is brought forward only once the bar reads 3 working with the five that wait.
  assert.ok(at("the epic's bar with three Working and five Queued after the launch") < at("b.cue('updates')"), 'the wait for 3 working comes before the board');
  // bw-cajp: after Confirm the Start preview closes itself and the viewer is back on the Dependencies graph they launched from;
  // the take does not re-open the Dispatch panel (no palette, no tab press: 'a bunch of clumsy movement').
  const afterConfirm = demo.slice(demo.indexOf("b.cue('updates')"), demo.indexOf("evidence.launchGraphBeads"));
  assert.ok(at("b.cue('updates')") < at('the Start preview closed, the Dispatch panel back on the Dependencies graph'), 'the take waits for the spot it launched from, on its cue');
  assert.ok(!/palette\(|clicks\.around\(/.test(afterConfirm), `nothing is re-opened or pressed between Confirm and the graph: ${afterConfirm.slice(0, 200)}`);
  assert.match(demo, /evidence\.barOnBoard[^\n]*\n[^\n]*'system'\), 3/,'asserted when the board appears');
  assert.match(demo, /regions\.list = await regionOf\(confirmPage/, 'the list of pieces is measured for the film\'s framing');
  assert.match(demo, /regions\.buttons = await regionOf\(confirmPage/, 'the buttons are measured for the film\'s framing');
  assert.match(demo, /regions\.menu = \{ left: Math\.min\(menu\.left, header\.left\)/, 'the menu with its header is measured for the film\'s framing');
  const clock = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'demo', 'beatCues.ts'), 'utf8');
  assert.match(clock, /rebase: \(\) => \{\s*start = Date\.now\(\);/, 'rebase restarts the beat clock');
});

test('the right-click and its pick are logged with a target each, and the sling beat holds the preview\'s list for long enough to read (bw-ddse AC1, AC4)', () => {
  const demo = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'demo', 'explainerSections457.demo.ts'), 'utf8');
  assert.match(demo, /clicks\.assertLogged\(\[[^\]]*'Open the epic menu', 'Start Epic…', 'Confirm'/, 'clicks.json has an entry for opening the menu and one for Start Epic…');
  const { cueAt } = require('./cues');
  const cues = s.beatCues({ estimate: true }).sling;
  // From the pick (about the second after the right-click) to the page coming to its buttons, the list is on screen.
  const listS = cueAt(cues, s.CUES.sling.buttons) - cueAt(cues, s.CUES.sling.start);
  assert.ok(listS >= 8, `the preview's list is up for ${listS.toFixed(1)} s of narration, from the right-click to its buttons`);
});

test('the merged bead hands off with evidence the decision screen embeds: a screenshot per criterion, committed on its branch', () => {
  for (const record of [true, false]) {
    const env = s.sessionEnv({ record, holds: s.beatHolds({ estimate: true }) });
    const given = JSON.parse(env.BW_FAKE_EVIDENCE)[s.MERGE_BEAD];
    assert.deepStrictEqual(Object.keys(given.criteria), ['1', '2'], 'both of its criteria');
    for (const c of Object.values(given.criteria)) {
      assert.ok(c.evidence && c.media.length === 1, JSON.stringify(c));
      const file = given.files.find((f) => f.rel === c.media[0]);
      assert.ok(file && fs.existsSync(file.from), `${c.media[0]} committed from a file in the repo`);
      assert.match(c.media[0], /\.png$/);
    }
    assert.deepStrictEqual(misplacedMedia(given.files.map((f) => f.rel)), [], 'verify\'s media check accepts every file it commits');
    assert.match(given.criteria[2].evidence, /\d+ passed/, 'the test run\'s summary');
  }
});

test('the asking bead raises its question after Sling epic and stays Working to the end; the merged bead hands off as it goes up', () => {
  const holds = s.beatHolds({ estimate: true });
  const dry = s.sessionEnv({ record: false, holds });
  assert.strictEqual(dry.BW_FAKE_TERMINAL_ASK, s.ASK_BEAD);
  assert.match(dry.BW_FAKE_TERMINAL_ASK_INPUT, /farewell\(\)/);
  // No broken farewell: nothing in this take fails the gate. The only scripted output is piece 1's working hello app (bw-harn).
  assert.deepStrictEqual(Object.keys(JSON.parse(dry.BW_FAKE_OUTPUT)), [s.MERGE_BEAD]);
  const lingers = (env) => Object.fromEntries(env.BW_FAKE_LINGERS.split(',').map((p) => p.split(':')).map(([id, n]) => [id, Number(n)]));
  assert.ok(lingers(dry)[s.ASK_BEAD] >= 3600, 'the asking bead is still Working at the close');
  assert.ok(lingers(dry)[s.THIRD_ROOT] >= 3600, 'piece 2, the third root, stays Working too');
  assert.ok(lingers(dry)[s.BLOCKED_BEAD] >= 3600, 'piece 4, started when piece 1 merges, stays Working too');
  assert.ok(lingers(dry)[s.MERGE_BEAD] > Number(dry.BW_FAKE_TERMINAL_ASK_AFTER), 'the merged bead is still Working when the question goes up');
  const rec = s.sessionEnv({ record: true, holds });
  const askAfter = Math.max(holds.sling + s.COLD_OPEN_HOLD_S + holds.parallel + holds.trust + holds.aware - s.ASK_EARLY, 60); // the cold open's still of the running pieces sits between sling and parallel
  assert.strictEqual(s.ASK_EARLY, 4 + s.RECONCILE_POLL_SECONDS, 'the question goes up 4s before the ask beat (bw-zdzd.9) plus the reconciler\'s 60s poll, which is what moves the bead to Waiting on you (bw-mjzh.5, bw-yhez)');
  assert.strictEqual(s.RECONCILE_POLL_SECONDS, 60);
  assert.strictEqual(Number(rec.BW_FAKE_TERMINAL_ASK_AFTER), askAfter, 'but never before 60s: a recorded take is slower than the holds (bw-dnkp)');
  assert.strictEqual(lingers(rec)[s.MERGE_BEAD], askAfter + 4, 'it hands off as the question goes up, so its verify runs under the ask');
  assert.strictEqual(s.answerKey(), '1', 'Just goodbye is the first option');
  assert.strictEqual(dry.BW_FAKE_STAYS, s.MERGE_BEAD, 'the merged bead idles at its prompt after its handoff, so Merge can close its terminal');
});

test('the take runs its sessions quiet and supplies the Handoff sentence, so nothing on screen says the session is scripted (bw-decx)', () => {
  for (const record of [true, false]) {
    const env = s.sessionEnv({ record, holds: s.beatHolds({ estimate: true }) });
    assert.strictEqual(env.BW_FAKE_QUIET, '1');
    assert.ok(env.BW_FAKE_HANDOFF && !/scripted|no real work/i.test(env.BW_FAKE_HANDOFF), env.BW_FAKE_HANDOFF);
    // The decision screen's Summary line too (bw-kjyw): the session's own words, never "Scripted session committed ...".
    assert.ok(env.BW_FAKE_SUMMARY && !/scripted/i.test(env.BW_FAKE_SUMMARY), env.BW_FAKE_SUMMARY);
  }
});

test('the verify gate runs pytest, relative to the bead\'s worktree (bw-harn AC1, AC3)', () => {
  assert.deepStrictEqual(s.gateCommands(), ['python -m pytest -q']);
  for (const c of s.gateCommands()) assert.ok(!/Z:|\.beads[\\/]worktrees|[A-Za-z]:[\\/]/.test(c), `no absolute path in ${c}`);
  const demo = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'demo', 'explainerSections457.demo.ts'), 'utf8');
  assert.match(demo, /python -m pytest -q/, 'the scenario checks the Checks row names the pytest command');
  assert.ok(demo.includes('Z:\\/|\\.beads\\/worktrees'), 'the scenario asserts the Checks command has no path into the checkout');
  assert.ok(demo.includes('checksRow.passing >= 1'), 'the scenario asserts passing is at least 1');
});

test('piece 1 commits a working hello.py and its six tests, and the Handoff names them (bw-harn AC1, AC2)', () => {
  const { execFileSync } = require('node:child_process');
  const env = s.sessionEnv({ record: false, holds: s.beatHolds({ estimate: true }) });
  const out = JSON.parse(env.BW_FAKE_OUTPUT)[s.MERGE_BEAD];
  const files = Object.fromEntries([{ file: out.file, content: out.content }, ...out.also].map((f) => [f.file, f.content]));
  assert.deepStrictEqual(Object.keys(files).sort(), ['hello.py', 'test_args.py']);
  assert.match(env.BW_FAKE_HANDOFF, /hello\.py/);
  for (const flag of ['--name', '--lang', '--bye']) assert.ok(env.BW_FAKE_HANDOFF.includes(flag), flag);
  assert.match(env.BW_FAKE_HANDOFF, /tests/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer457-hello-'));
  try {
    for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), c);
    assert.strictEqual((files['test_args.py'].match(/^def test_/gm) ?? []).length, 6, 'six tests');
    assert.strictEqual(execFileSync('python', ['hello.py'], { cwd: dir, encoding: 'utf8' }).trim(), 'Hello, world!');
    assert.strictEqual(execFileSync('python', ['hello.py', '--name', 'Ada', '--lang', 'fr'], { cwd: dir, encoding: 'utf8' }).trim(), 'Bonjour, Ada!');
    assert.match(execFileSync('python', ['-m', 'pytest', '-q'], { cwd: dir, encoding: 'utf8' }), /6 passed/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('clicks.json is checked against clicks.js and against the number of scripted clicks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer457-clicks-'));
  try {
    const click = (t) => ({ t, rect: { x: 10, y: 20, width: 30, height: 40 }, label: `c${t}` });
    const write = (clicks) => fs.writeFileSync(path.join(dir, 'clicks.json'), JSON.stringify({ version: 1, width: 3840, height: 2088, clicks }));
    write(Array.from({ length: s.SCRIPTED_CLICKS }, (_, i) => click(i)));
    assert.strictEqual(s.checkClicks(dir).clicks.length, 17);
    write([click(0)]);
    assert.throws(() => s.checkClicks(dir), /1 clicks, the scenario scripts 17/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every phrase the take acts on is spoken in its beat, in the order the take acts (bw-zdzd.9)', () => {
  const { cueAt } = require('./cues');
  const cues = s.beatCues({ estimate: true });
  for (const [mark, phrases] of Object.entries(s.CUES)) {
    assert.ok(cues[mark], `${mark} is one of the take's beats`);
    const at = Object.values(phrases).map((p) => cueAt(cues[mark], p));
    for (let i = 1; i < at.length; i++) assert.ok(at[i] > at[i - 1], `${mark}: "${Object.values(phrases)[i]}" comes after "${Object.values(phrases)[i - 1]}"`);
  }
  assert.deepStrictEqual(Object.keys(s.CUES), ['sling', 'parallel', 'trust', 'aware', 'ask', 'verify', 'decide']);
});

test('the trust beat opens on the gates diagram, so the take opens the Gates page on "You can set up your rules": the policy, then the lock', () => {
  assert.deepStrictEqual(Object.keys(s.CUES.trust), ['rules', 'locked'], 'the diagram carries "can build, but can\'t merge"');
  assert.strictEqual(s.CUES.trust.rules, 'You can set up your rules');
  assert.strictEqual(s.CUES.sling.start, 'launch the whole epic');
  // The preview stays up while the narration names the plan; the page comes to its buttons; Confirm is clicked once it has; then the page changes.
  assert.deepStrictEqual(Object.keys(s.CUES.sling), ['start', 'buttons', 'confirm', 'updates']);
  assert.strictEqual(s.CUES.sling.confirm, 'the plan goes in');
  assert.ok(!/sleep\(RECORD \? 1200/.test(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'demo', 'explainerSections457.demo.ts'), 'utf8')), 'no fixed 1.2 s glance at the preview: Confirm waits for its words');
  const demo = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'demo', 'explainerSections457.demo.ts'), 'utf8');
  assert.ok(!/b\.cue\('build'\)|b\.cue\('start'\);\s*await palette\('Beadweaver: Show Gates'\)/.test(demo), 'no Ready to merge step');
  // bw-rzpw: opened and its content awaited before the beat is marked, so the footage has no blank frames.
  const open = demo.indexOf("palette('Beadweaver: Show Gates')");
  const content = demo.indexOf("'the Gates page with its content'");
  const mark = demo.indexOf("clicks.mark('trust')");
  assert.ok(open > 0 && open < content && content < mark, 'the Gates page opens and its content is awaited before the trust beat is marked');
});

test('the Gates page is held at its top, then scrolled slowly to the Merge gate before Locked is ringed (bw-rzpw)', () => {
  assert.ok(s.GATES_PLAN.topHoldS >= s.GATES_MIN.topHoldS && s.GATES_PLAN.scrollS >= s.GATES_MIN.scrollS, 'the plan meets the floor');
  assert.strictEqual(s.GATES_MIN.topHoldS, 1.5);
  assert.strictEqual(s.GATES_MIN.scrollS, 2);
  const ok = { contentBeforeMark: true, topHoldS: 2, scrollS: 3, scrolledPx: 400 };
  assert.strictEqual(s.checkGatesPage(ok), ok);
  assert.throws(() => s.checkGatesPage(undefined), /no gatesPage/);
  assert.throws(() => s.checkGatesPage({ ...ok, contentBeforeMark: false }), /before the trust beat was marked/);
  assert.throws(() => s.checkGatesPage({ ...ok, topHoldS: 1.4 }), /held at its top 1\.4s/);
  assert.throws(() => s.checkGatesPage({ ...ok, scrollS: 1.9 }), /scrolled over 1\.9s/);
  assert.throws(() => s.checkGatesPage({ ...ok, scrolledPx: 0 }), /did not scroll/);
  const demo = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'demo', 'explainerSections457.demo.ts'), 'utf8');
  const hold = demo.indexOf('gatesPlan.topHoldS * 1000');
  const scroll = demo.indexOf('gatesPlan.scrollS * 1000');
  const ring = demo.indexOf("await lightGates(`${policy}.querySelector('.chip.lock')`)");
  assert.ok(hold > 0 && hold < scroll && scroll < demo.indexOf('checkGatesPage') && demo.indexOf('checkGatesPage') < ring, 'hold, scroll, the check, then Locked ringed');
  assert.match(demo, /evidence\.gatesPage = /, 'the timing is written to sections457.json');
});

test('the trust beat films the Gates page: a team policy with a lock is committed to main for its Locked chip (bw-qkbm)', () => {
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer457-policy-'));
  try {
    const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...a], { cwd: dir, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'init');
    s.landTeamPolicy(dir);
    const landed = JSON.parse(git('show', 'refs/beadweaver/main:.beadweaver/settings.json'));
    assert.deepStrictEqual(landed, s.TEAM_POLICY);
    assert.ok(landed.gates.merge.lock, 'the Merge gate is locked by the team');
    assert.strictEqual(git('rev-parse', 'refs/beadweaver/main'), git('rev-parse', 'main'), 'the integration ref is main, so bead branches descend from it');
    assert.strictEqual(git('status', '--porcelain'), '', 'the policy is committed, not left in the tree');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// bw-qwwa AC1: the take sets plan billing and a kept rate itself, whatever account records it.
test('the take sets plan billing and a seeded rate itself: extra usage off, no API route in the launch environment, the rate kept in its own profile (bw-qwwa AC1)', () => {
  const Module = require('node:module');
  const root = path.join(__dirname, '..', '..', '..');
  const load = (file) => {
    const { outputFiles } = require('esbuild').buildSync({ entryPoints: [path.join(root, 'src', 'dispatch', file)], bundle: true, platform: 'node', format: 'cjs', target: 'node20', write: false });
    const m = new Module(path.join(root, `${file}.bundle.js`));
    m.paths = Module._nodeModulePaths(root);
    m._compile(outputFiles[0].text, m.id);
    return m.exports;
  };
  const { classifyBilling } = load('billingMode.ts');
  const { parseDemoCapacity, demoCapacitySource } = load('demoCapacity.ts');
  const { parseKeptRate } = load('keptRate.ts');

  // The capacity reading the take is given: extra usage off.
  const steps = parseDemoCapacity(fs.readFileSync(s.DEMO_CAPACITY, 'utf8'));
  assert.strictEqual(steps[0].extraUsageEnabled, false, 'capacity.json says extra usage is off');
  return demoCapacitySource(steps)().then((reading) => {
    // The recorder's own environment names every route that would bill the take per token; the take blanks each.
    const hostile = Object.fromEntries(s.API_ROUTE_VARIABLES.map((n) => [n, '1']));
    assert.strictEqual(classifyBilling({ env: hostile, reading }), 'api', 'left in the environment, a key or provider switch makes the take api-billed');
    const launched = { ...hostile, ...s.planBillingEnv() };
    assert.deepStrictEqual(Object.keys(s.planBillingEnv()).sort(), [...s.API_ROUTE_VARIABLES].sort(), 'every API route is cleared');
    assert.strictEqual(classifyBilling({ env: launched, reading }), 'plan', 'with them cleared, the reading with extra usage off is plan billing');
    const withExtra = { ...reading, extraUsage: { ...reading.extraUsage, isEnabled: true } };
    assert.strictEqual(classifyBilling({ env: launched, reading: withExtra }), 'plan+extra', 'extra usage on would be plan+extra: the flag is what keeps it plan');
  }).then(() => {
    // The kept rate, in the take's own profile's global storage, read by the extension's own parser.
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer457-rate-'));
    try {
      s.seedKeptRate(profile);
      assert.ok(s.keptRateFile(profile).startsWith(profile), 'inside the take\'s profile, not the recorder\'s');
      assert.ok(s.keptRateFile(profile).endsWith(path.join('User', 'globalStorage', 'beadweaver.beadweaver', 'kept-rate.json')));
      const kept = parseKeptRate(fs.readFileSync(s.keptRateFile(profile), 'utf8'));
      assert.ok(kept.week.perMillionTokens > 0 && kept.window.perMillionTokens > 0, 'a rate for each period');
    } finally {
      fs.rmSync(profile, { recursive: true, force: true });
    }
  });
});
