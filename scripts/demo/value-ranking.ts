/**
 * "The owner's order is what runs" demo (bw-kkqa.4), the last child of bw-kkqa (it absorbs bw-1wr.20).
 *
 * The problem it answers (the epic's Customer value line): the person deciding what agents work on next could not say
 * which work is worth more per unit of effort, so the queue launched the wrong thing first. Walkthrough, in a real VS Code
 * window over a throwaway fixture store the runner seeds for this run alone: judge two epics in the Edit Bead form,
 * Sort by score, see the order change and the why-bar explain it, see the Options tab (what launches next) follow that
 * order, drag a bead and see the order survive a refresh with its priority untouched, then the value ledger and the
 * option cards with forgone value.
 *
 * Run via: npm run demo:value-ranking
 * Output:  docs/demos/bw-kkqa/ (screenshots/, README.md)
 */
import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, WebElement, By, InputBox, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-kkqa');
const FIXTURE = process.env.BW_DEMO_PATH ?? '';
const SETTLE = 1500;
const LONG_SETTLE = 4000;

/** Two epics that each hold a ready bead in the seeded fixture; the judgments below go on whichever lists second. */
/** The band both epics share; P0 so their beads head the Options list ahead of the fixture's other ready work. */
const BAND = '0';
const EPICS = ['demo-cli', 'demo-obs'] as const;
/** The epic whose own beads the drag step reorders: two ready beads in one group. */
const DRAG_EPIC = 'demo-obs';
const DRAG_BEADS = ['demo-obs1', 'demo-obs6'] as const;

interface Step {
  title: string;
  caption: string;
  body: string;
  shots: string[];
}
const steps: Step[] = [];
const failures: string[] = [];
let current: Step | undefined;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** bd's npm shim cannot be spawned without a shell on Windows: run its bd.js with node. */
function bd(...args: string[]): string {
  let cmd = 'bd';
  let pre: string[] = [];
  if (process.platform === 'win32') {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
      if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) {
        cmd = 'node';
        pre = [js];
        break;
      }
    }
  }
  const r = spawnSync(cmd, [...pre, ...args], { cwd: FIXTURE, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`bd ${args.join(' ')} failed: ${r.stderr || r.error}`);
  }
  return r.stdout;
}

function beadJson(id: string): Record<string, unknown> {
  const parsed = JSON.parse(bd('show', id, '--json'));
  return (Array.isArray(parsed) ? parsed[0] : parsed) as Record<string, unknown>;
}

suite("The owner's order is what runs (bw-kkqa.4)", function () {
  this.timeout(20 * 60_000);
  let view: WebView | undefined;
  const driver = () => VSBrowser.instance.driver;

  function begin(title: string, caption: string, body: string): void {
    current = { title, caption, body, shots: [] };
    steps.push(current);
  }
  function check(ok: boolean, what: string, detail = ''): void {
    console.log(`  [${ok ? 'ok' : 'FAIL'}] ${what}${detail ? ` (${detail})` : ''}`);
    if (!ok) {
      failures.push(`${current?.title ?? '?'}: ${what}${detail ? ` (${detail})` : ''}`);
    }
  }
  async function shot(name: string): Promise<void> {
    await sleep(600);
    const img = await driver().takeScreenshot();
    const file = `screenshots/${String(steps.length).padStart(2, '0')}-${name}.png`;
    fs.writeFileSync(path.join(OUT, file), Buffer.from(img, 'base64'));
    current?.shots.push(file);
    console.log(`  Captured: ${file}`);
  }
  const js = <T>(script: string, ...args: unknown[]): Promise<T> => driver().executeScript<T>(script, ...args);

  async function enter(marker: string): Promise<WebView> {
    const v = new WebView();
    await v.switchToFrame(20_000);
    await driver().wait(until.elementLocated(By.css(marker)), 20_000);
    view = v;
    return v;
  }
  async function leave(): Promise<void> {
    if (view) {
      await view.switchBack();
      view = undefined;
    }
  }
  const css = (sel: string): Promise<WebElement> => view!.findWebElement(By.css(sel));
  const cssAll = (sel: string): Promise<WebElement[]> => view!.findWebElements(By.css(sel));
  const command = async (name: string): Promise<void> => {
    await leave();
    // One panel open at a time: with two webview editors open, WebView() can pick the wrong one.
    await new Workbench().executeCommand('View: Close All Editors');
    await sleep(800);
    // The palette can still be settling right after a window or editor change: retry a failed run.
    for (let attempt = 1; ; attempt++) {
      try {
        await sleep(800);
        await new Workbench().executeCommand(name);
        return;
      } catch (e) {
        if (attempt >= 3) {
          throw e;
        }
        await driver().actions().sendKeys('').perform(); // Escape
        await sleep(1500);
      }
    }
  };
  const openDispatch = async (): Promise<void> => {
    await command('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    await enter('.ledger');
    await showBeads(); // the epic column and the Beads list live on this centre tab; the panel opens on Now
  };
  const refreshDispatch = async (): Promise<void> => {
    await command('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    await openDispatch();
  };
  const epicOrder = (): Promise<string[]> =>
    js<string[]>("return Array.from(document.querySelectorAll('.epic-row .epic .title .id')).map(e => e.textContent.trim());");
  const showBeads = async (): Promise<void> => {
    const btn = await view!.findWebElement(By.xpath(".//*[@role='tab' or self::button][normalize-space(text())='Beads']"));
    await btn.click();
    await sleep(SETTLE);
  };
  /** The bead ids of the Beads list, top to bottom, restricted to `ids`. */
  const beadOrder = (ids: readonly string[]): Promise<string[]> =>
    js<string[]>(
      "const want = arguments[0]; return Array.from(document.querySelectorAll('.bead-row .row .meta')).map(e => e.textContent.trim().split(' ')[0]).filter(id => want.includes(id));",
      ids,
    );

  /** Picks `id` in an Edit Bead / Show Bead style picker and returns once the pick is made. */
  async function pickById(id: string): Promise<void> {
    const picker = await InputBox.create(10_000);
    await picker.setText(id);
    await sleep(1200);
    const picks = await picker.getQuickPicks();
    let chosen = picks[0];
    for (const p of picks) {
      if (new RegExp(`(^|\\s)${id}(\\s|$)`).test(await p.getText())) {
        chosen = p;
        break;
      }
    }
    assert.ok(chosen, `a pick for ${id}`);
    await chosen.select();
    await sleep(LONG_SETTLE);
  }

  /** Opens Edit Bead for `id`, sets the three judgment selects, shots the form, saves. */
  async function judge(id: string, value: string, flywheel: string, size: string, shotName?: string): Promise<void> {
    await command('Beadweaver: Edit Bead…');
    await pickById(id);
    try {
      await enter('#bf-judgment');
    } catch (e) {
      fs.writeFileSync(path.join(OUT, 'debug-edit-bead.png'), Buffer.from(await driver().takeScreenshot(), 'base64'));
      throw e;
    }
    await js(
      `const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
       set(document.getElementById('bf-value'), arguments[0]); set(document.getElementById('bf-flywheel'), arguments[1]); set(document.getElementById('bf-size'), arguments[2]);
       document.getElementById('bf-judgment').scrollIntoView({ block: 'center' });`,
      value,
      flywheel,
      size,
    );
    await sleep(SETTLE);
    if (shotName) {
      await shot(shotName);
    }
    await (await css('#bf-save')).click();
    await sleep(LONG_SETTLE);
    await leave();
    // Save lands through bd a moment after the click: poll for the three keys.
    let meta = JSON.stringify(beadJson(id));
    for (let i = 0; i < 20 && !(meta.includes('rank_value') && meta.includes('rank_flywheel') && meta.includes('rank_size')); i++) {
      await sleep(500);
      meta = JSON.stringify(beadJson(id));
    }
    check(meta.includes('rank_value') && meta.includes('rank_flywheel') && meta.includes('rank_size'), `${id}: Save wrote value ${value}, flywheel ${flywheel}, size ${size}`);
    await new Workbench().executeCommand('View: Close All Editors');
    await sleep(SETTLE);
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    assert.ok(FIXTURE, 'run through npm run demo:value-ranking (the runner seeds the fixture store)');
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    // One priority band (P0) for both epics, so the owner's judgment (not priority) decides which lists first.
    for (const id of EPICS) {
      bd('update', id, '--priority', BAND);
    }
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Notifications: Clear All');
  });

  suiteTeardown(async () => {
    try {
      await leave();
    } catch {
      // the window is already gone
    }
    const lines = [
      "# Demo: the owner's order is what runs",
      '',
      `Generated by \`npm run demo:value-ranking\` on ${new Date().toISOString().slice(0, 10)}, in a real VS Code window over a throwaway fixture store seeded for this run alone (the complex scenario, [docs/testing.md](../../testing.md)).`,
      '',
      "**The problem (the epic's Customer value line):** the person deciding what agents work on next could not say which work is worth more per unit of effort, so the queue launched the wrong thing first. Below, the owner judges two epics, the order changes to match, the panel explains why, and what launches next follows that order.",
      '',
      '> The "launch" step shows the Options tab: its first card is the bead the Sling button starts first. No session is started in this walkthrough.',
      '',
    ];
    for (const [n, s] of steps.entries()) {
      lines.push(`## ${n + 1}. ${s.caption}`, '', s.body, '');
      for (const f of s.shots) {
        lines.push(`![${s.caption}](${f})`, '', `*${s.caption}*`, '');
      }
    }
    lines.push('## Checks', '', failures.length === 0 ? 'Every check held in the live window.' : `${failures.length} check(s) FAILED:`, '');
    for (const f of failures) {
      lines.push(`- ${f}`);
    }
    fs.writeFileSync(path.join(OUT, 'README.md'), lines.join('\n') + '\n');
    if (failures.length) {
      throw new Error(`${failures.length} check(s) FAILED:\n  - ${failures.join('\n  - ')}`);
    }
  });

  test('walkthrough', async function () {
    // 1 -- the order before anyone judged anything
    begin('Before', 'Before: no judgments, so the order says nothing about value', 'Both epics sit in the same priority band with no value, flywheel or size set. Their order is an accident of creation.');
    await openDispatch();
    const before = (await epicOrder()).filter((id) => (EPICS as readonly string[]).includes(id));
    check(before.length === 2, 'both fixture epics are listed', before.join(', '));
    const [first, second] = before;
    await shot('before');

    // 2 -- judge them: the one listed second is the valuable one
    begin('Judge', 'Edit Bead judgment fields', `The owner opens Edit Bead on each epic and sets Value, Flywheel and Size. ${second} (listed second) is high value, quick to do; ${first} (listed first) is low value and big.`);
    await judge(second, '5', '4', '2', 'edit-bead-judgment-high');
    await judge(first, '2', '1', '5', 'edit-bead-judgment-low');

    // 3 -- Sort by score
    begin('Sort', 'Sort by score', 'Sort by score… rewrites the epics\' stack rank by priority, then score. The epic worth more per unit of effort moves up; the priority band is untouched.');
    await openDispatch();
    await refreshDispatch();
    await (await css('.sort-by-score')).click();
    await leave();
    const picker = await InputBox.create(10_000);
    await picker.selectQuickPick('The epics');
    await sleep(LONG_SETTLE);
    await enter('.ledger');
    const sorted = (await epicOrder()).filter((id) => (EPICS as readonly string[]).includes(id));
    check(sorted[0] === second && sorted[1] === first, `the order changed: ${before.join(' > ')} became ${sorted.join(' > ')}`);
    check(String(beadJson(second).priority) === BAND && String(beadJson(first).priority) === BAND, 'both epics are still P0 (sorting touched stack rank, not priority)');
    await shot('sort-by-score');

    // 4 -- why-bar
    begin('Why', 'The why-bar', `Open a ready bead of the top epic in the Beads list: the why-bar shows the score as stacked contributions (value, flywheel, unblocks, in flight, age), so the order is explained rather than asserted.`);
    await showBeads();
    const rows = await cssAll('.bead-row .row');
    let opened = false;
    for (const r of rows) {
      const meta = await (await r.findElement(By.css('.meta'))).getText();
      if (/^demo-obs1|^demo-cli2/.test(meta.trim())) {
        await r.click();
        opened = true;
        break;
      }
    }
    check(opened, 'a bead of the judged epics is selectable');
    await sleep(SETTLE);
    const why = await cssAll('.why-bar');
    check(why.length > 0, 'the why-bar is drawn for the selected bead');
    if (why.length) {
      await js("arguments[0].scrollIntoView({ block: 'center' });", why[0]);
    }
    await shot('why-bar');

    // 5 -- launch follows stack rank
    begin('Launch', 'Launch follows stack rank', 'The Options tab lists what can start, in stack-rank order; its first card is the one Sling starts first. It is a bead of the epic the owner judged higher, not of the one that merely listed first before.');
    await command('Beadweaver: Open Planning');
    await sleep(LONG_SETTLE);
    await enter('.tabs');
    await js("Array.from(document.querySelectorAll('[role=tab]')).find(t => t.textContent.trim() === 'Options').click();");
    await sleep(SETTLE);
    const cardIds = await js<string[]>("return Array.from(document.querySelectorAll('.option-card .id')).map(e => e.textContent.trim());");
    const prefix = second === 'demo-obs' ? 'demo-obs' : 'demo-cli';
    const lowPrefix = prefix === 'demo-obs' ? 'demo-cli' : 'demo-obs';
    const iHigh = cardIds.findIndex((id) => id.startsWith(prefix));
    const iLow = cardIds.findIndex((id) => id.startsWith(lowPrefix));
    check(iHigh >= 0 && (iLow < 0 || iHigh < iLow), 'the judged-higher epic\'s bead is offered before the judged-lower one', cardIds.join(', '));
    await shot('launch-order');

    // 6 -- a drag that sticks
    begin('Drag', 'A drag that survives refresh with priority unchanged', `Back in the Dispatch panel, the owner drags the lower of two ready beads of ${DRAG_EPIC} (${DRAG_BEADS.join(" and ")}) above the other. After a refresh the order is the dragged one, and the bead's priority is the same as before: a drag writes stack rank only.`);
    await openDispatch();
    await showBeads();
    const prioBefore = String(beadJson(DRAG_BEADS[1]).priority);
    const order0 = await beadOrder(DRAG_BEADS);
    check(order0.length === 2, 'both drag beads are listed', order0.join(', '));
    const [top, moved] = order0.length === 2 ? order0 : [DRAG_BEADS[0], DRAG_BEADS[1]];
    // The panel's drag state is set by handlers that re-render between events, so each event goes in its own call.
    const fire = (type: string, which: 'src' | 'dst'): Promise<boolean> =>
      js<boolean>(
        `const rowOf = (id) => Array.from(document.querySelectorAll('.bead-row')).find(r => r.querySelector('.meta') && r.querySelector('.meta').textContent.trim().startsWith(id));
         const src = rowOf(arguments[2]), dst = rowOf(arguments[1]);
         if (!src || !dst) return false;
         window.__bwDt = window.__bwDt || new DataTransfer();
         const el = arguments[3] === 'src' ? src.querySelector('.handle') : dst.closest('section');
         const y = arguments[3] === 'src' ? src.getBoundingClientRect().top + 5 : dst.getBoundingClientRect().top + 2;
         el.dispatchEvent(new DragEvent(arguments[0], { bubbles: true, cancelable: true, dataTransfer: window.__bwDt, clientX: dst.getBoundingClientRect().left + 20, clientY: y }));
         return true;`,
        type,
        top,
        moved,
        which,
      );
    let dragged = await fire('dragstart', 'src');
    await sleep(500);
    dragged = dragged && (await fire('dragover', 'dst'));
    check(dragged, `${moved} is dragged over ${top}`);
    await sleep(700);
    await shot('drag-in-progress');
    await fire('drop', 'dst');
    await sleep(300);
    await fire('dragend', 'src');
    await sleep(LONG_SETTLE);
    let afterDrop = await beadOrder(DRAG_BEADS);
    for (let i = 0; i < 20 && afterDrop[0] !== moved; i++) {
      await sleep(500); // the reorder is written through bd, then the list redraws
      afterDrop = await beadOrder(DRAG_BEADS);
    }
    check(afterDrop[0] === moved, 'the dragged bead now lists first', afterDrop.join(', '));
    await refreshDispatch();
    await showBeads();
    const afterRefresh = await beadOrder(DRAG_BEADS);
    check(afterRefresh[0] === moved, 'the order survives a refresh', afterRefresh.join(', '));
    check(String(beadJson(moved).priority) === prioBefore, `${moved} priority is unchanged by the drag`, `P${prioBefore}`);
    await shot('drag-survives-refresh');

    // 7 -- the ledger
    begin('Ledger', 'The value ledger', 'The Ledger tab says what the idle capacity is costing: how many slots are idle and how much value is waiting behind them, with in-session beads as filled slots.');
    await command('Beadweaver: Open Planning');
    await sleep(LONG_SETTLE);
    await enter('.tabs');
    await js("Array.from(document.querySelectorAll('[role=tab]')).find(t => t.textContent.trim() === 'Ledger').click();");
    await sleep(SETTLE);
    const line = await (await css('.ledger-line')).getText();
    check(/\d+ slots? idle, [\d.]+ value waiting/.test(line), 'the ledger line reads "N slots idle, X value waiting"', line);
    await shot('value-ledger');

    // 8 -- option cards
    begin('Options', 'The option cards', 'The Options tab again: each card shows its value bar, how much it opens, and the value forgone by choosing it over the best alternative on the table.');
    await js("Array.from(document.querySelectorAll('[role=tab]')).find(t => t.textContent.trim() === 'Options').click();");
    await sleep(SETTLE);
    const forgone = await js<string[]>("return Array.from(document.querySelectorAll('.option-forgone')).map(e => e.textContent.trim());");
    check(forgone.length > 0 && forgone.every((t) => /^(Forgoes [\d.]+ value|Best value of these)$/.test(t)), 'every card states its forgone value', forgone.join(' | '));
    await shot('option-cards');
    await leave();
  });
});
