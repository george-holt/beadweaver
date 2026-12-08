/**
 * VS Code UI capture for bw-hfze.5: one bead's journey -- waiting on the user, working, done -- read on the four surfaces
 * (the sidebar's Active Beads pane, the Dispatch panel's Now tab, its ledger row and one Graph lane), with one word per state.
 * At each stage the state words are outlined, the four crops are laid side by side (sharp), and every state word read off a
 * surface is checked against the retired words (vocabulary.test.ts's list): the run fails if one is on screen.
 *
 * Run via: npm run demo:vocabulary
 * Output:  .beads/bw-media/bw-hfze.5/ of the main checkout, not committed (stage-N-<word>.png, the four crops under surfaces/, words.json)
 */
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { ActivityBar, By, until, VSBrowser, WebElement, WebView, Workbench } from 'vscode-extension-tester';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sharp = require('sharp') as typeof import('sharp').default;

// Demo output is not committed (the media rule): it goes to the shared, ignored .beads/bw-media/<bead>/ that media-dir.js creates and prints.
const OUT_DIR = process.env.BW_DEMO_OUT ?? execSync('node scripts/demo/media-dir.js bw-hfze.5', { cwd: path.resolve(__dirname, '../..'), encoding: 'utf8' }).trim();
const SURFACES_DIR = path.join(OUT_DIR, 'surfaces');
const SETTLE = 2500;
const LONG_SETTLE = 4000;
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';
const HIGHLIGHT = 'outline: 3px solid #ff2d95 !important; outline-offset: -3px; background-color: rgba(255,45,149,0.22) !important;';
/** The words bw-hfze.2/.4 retired as a state or group on screen (the list in src/test/suite/vocabulary.test.ts). */
const RETIRED = /^(Gated|Needs planning|Eligible|Yours|The user’s|In session|In chat|Retrying|Input needed|Send back|Take over|Talk|Waiting on (you|the user)|Needs you|Landed|Blocked|Deferred|Unlocks|In flight|Ready now|Ready, needs setup|One step|Further out|\d steps?|3\+ steps|Outside|Session lost|Parked.*|PR open)$/;

interface Stage {
  name: string;
  /** The one group word every surface shows for the bead at this stage. */
  group: string;
  /** Moves the bead to this stage in the demo workspace. */
  move: (id: string) => void;
}

const bd = (args: string): string => execSync(`bd ${args}`, { cwd: DEMO_PATH, encoding: 'utf8' });
const STAGES: Stage[] = [
  { name: 'needs-the-user', group: 'Needs the user', move: () => undefined }, // the complex seed already has it waiting (a question)
  { name: 'working', group: 'Working', move: (id) => bd(`update ${id} --remove-label dispatch-waiting --add-label dispatch-verifying`) },
  { name: 'done', group: 'Done', move: (id) => { bd(`update ${id} --remove-label dispatch-verifying`); bd(`close ${id} --reason "bw-hfze.5 demo"`); } },
];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('bw-hfze.5 Demo Capture: one word per state on four surfaces', function () {
  this.timeout(10 * 60_000);
  const driver = () => VSBrowser.instance.driver;
  let workbench: Workbench;
  let id = '';
  let title = '';
  let epicId = '';
  const words: Record<string, Record<string, string[]>> = {};

  async function crop(name: string, el: WebElement): Promise<string> {
    const file = path.join(SURFACES_DIR, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(await el.takeScreenshot(), 'base64'));
    console.log(`  Captured: surfaces/${name}.png`);
    return file;
  }

  /** Outlines every element `selector` matches whose text satisfies `match` (run inside the frame the element lives in) and returns those texts. */
  async function mark(selector: string, match: string): Promise<string[]> {
    return (await driver().executeScript(
      `const out = []; for (const e of document.querySelectorAll(arguments[0])) { const t = (e.innerText || e.textContent || '').trim(); if (new RegExp(arguments[1]).test(t)) { e.style.cssText += ';' + arguments[2]; out.push(t.replace(/\\s+/g, ' ')); } } return out;`,
      selector, match, HIGHLIGHT,
    )) as string[];
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    fs.mkdirSync(SURFACES_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    workbench = new Workbench();
    const waiting = JSON.parse(bd('list --label dispatch-waiting --json')) as { id: string; title: string }[];
    if (waiting.length === 0) {
      throw new Error('the complex scenario needs a bead waiting on the user (dispatch-waiting)');
    }
    id = waiting[0].id;
    title = waiting[0].title;
    epicId = (JSON.parse(bd(`show ${id} --json`)) as { parent?: string }[])[0].parent ?? '';
    console.log(`  Journey bead: ${id} ${title}`);
  });

  for (const [n, stage] of STAGES.entries()) {
    test(`${n + 1}-${stage.name}`, async function () {
      stage.move(id);
      if (stage.group === 'Done') {
        await sleep(15_000); // the extension reads bd's export, which trails a close by a moment
        await workbench.executeCommand('Beadweaver: Refresh');
      }
      const seen: Record<string, string[]> = {};
      words[stage.name] = seen;
      const files: string[] = [];

      // 1. The sidebar: the bead's group header and its row.
      const control = await new ActivityBar().getViewControl('Beadweaver');
      await control?.openView();
      await sleep(SETTLE);
      await workbench.executeCommand('Beadweaver: Refresh');
      await sleep(LONG_SETTLE);
      const titleRe = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // The group header is the nearest level-1 row above the bead's own row.
      // The tree recycles row elements, so an outline from the last stage is cleared first; a collapsed group (Done) is opened.
      const rowsJs = `const rows = () => [...document.querySelectorAll('.part.sidebar .monaco-list-row')];`;
      await driver().executeScript(
        `${rowsJs} rows().forEach((r) => { r.style.outline = ''; r.style.backgroundColor = ''; });
         const g = rows().find((r) => r.getAttribute('aria-level') === '1' && (r.textContent || '').trim().startsWith(arguments[0]));
         if (g && g.getAttribute('aria-expanded') === 'false') { g.click(); }`,
        stage.group,
      );
      await sleep(SETTLE);
      seen.sidebar = (await driver().executeScript(
        `${rowsJs} const list = rows(); const i = list.findIndex((r) => new RegExp(arguments[0]).test(r.textContent || ''));
         if (i < 0) { return []; } let j = i; while (j > 0 && list[j].getAttribute('aria-level') !== '1') { j--; }
         list[i].style.cssText += ';' + arguments[1]; list[j].style.cssText += ';' + arguments[1]; return [(list[j].textContent || '').trim()];`,
        titleRe, HIGHLIGHT,
      )) as string[];
      files.push(await crop(`${n + 1}-1-sidebar`, await driver().findElement(By.css('.part.sidebar'))));

      // 2. The Dispatch panel: Now tab (the column the bead is in), then the ledger row above it.
      await workbench.executeCommand('Beadweaver: Open Dispatch');
      await sleep(SETTLE * 2);
      const web = new WebView();
      await web.switchToFrame(20_000);
      const tab = async (label: string): Promise<void> => {
        const b = await driver().wait(until.elementLocated(By.xpath(`//div[contains(@class,'tabs')]/button[normalize-space()='${label}']`)), 20_000);
        await b.click();
        await sleep(SETTLE);
      };
      await tab('Now');
      const idRe = id.replace(/^bw-/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      seen.now = (await driver().executeScript(
        `const out = []; for (const col of document.querySelectorAll('.now-col')) { if (new RegExp(arguments[0]).test(col.textContent || '') ) { const h = col.querySelector('h3'); if (h) { h.style.cssText += ';' + arguments[1]; out.push(h.textContent.trim()); } } } return out;`,
        idRe, HIGHLIGHT,
      )) as string[];
      // A long column (Done) would shrink the crop to nothing: cap each column's height for the capture.
      await driver().executeScript(`document.querySelectorAll('.now-col').forEach((c) => { c.style.maxHeight = '420px'; c.style.overflow = 'hidden'; });`);
      files.push(await crop(`${n + 1}-2-now`, await driver().findElement(By.css('.now-page'))));

      // 3. The ledger row: the state-bar segment that carries the group's word.
      seen.ledger = await mark('.ledger .state-bar .seg, .ledger .state-bar [role="listitem"], .ledger .state-bar button', stage.group);
      files.push(await crop(`${n + 1}-3-ledger`, await driver().findElement(By.css('.ledger'))));

      // 4. One Graph lane: the bead's card with its state label.
      await tab('Graph');
      const cards = await driver().findElements(By.css(`.card[data-id="${id}"]`));
      if (cards.length === 0) {
        await driver().executeScript(`const l = [...document.querySelectorAll('label')].find((e) => /Show done/.test(e.textContent || '')); const c = l && l.querySelector('input[type=checkbox]'); if (c && !c.checked) { c.click(); }`);
        await sleep(SETTLE);
      }
      if (stage.group === 'Done') {
        // The Graph draws open beads only (no Show done toggle when no lane holds a closed bead): a finished bead's card is gone and
        // its epic's lane head counts it under "done". That count is the Graph's Done word.
        const head = (await driver().executeScript(
          `const heads = [...document.querySelectorAll('.group-done')].map((e) => e.parentElement).filter((p) => (p.textContent || '').includes(arguments[0])); let e = heads[0]; while (e && e.parentElement && e.getBoundingClientRect().width < 400 && e.parentElement.getBoundingClientRect().height <= 200) { e = e.parentElement; } return e || null;`,
          epicId,
        )) as WebElement | null;
        if (head === null) {
          throw new Error(`no lane head for ${epicId} on the Graph`);
        }
        await driver().executeScript('arguments[0].scrollIntoView({ block: "center" })', head);
        seen.graph = (await driver().executeScript(`const g = arguments[0].querySelector('.group-done'); if (!g) { return []; } g.style.cssText += ';' + arguments[1]; return ['Done: ' + g.textContent.trim()];`, head, HIGHLIGHT)) as string[];
        files.push(await crop(`${n + 1}-4-graph`, head));
      } else {
        const card = await driver().wait(until.elementLocated(By.css(`.card[data-id="${id}"]`)), 30_000);
        await driver().executeScript('arguments[0].scrollIntoView({ block: "center" })', card);
        await sleep(800);
        seen.graph = (await driver().executeScript(
          `const l = arguments[0].querySelector('.state-label'); if (!l) { return []; } l.style.cssText += ';' + arguments[1]; return [l.textContent.trim()];`,
          card, HIGHLIGHT,
        )) as string[];
        const lane = (await driver().executeScript('return arguments[0].closest(".lane") || arguments[0].parentElement', card)) as WebElement;
        files.push(await crop(`${n + 1}-4-graph`, lane));
      }
      await web.switchBack();

      // The four crops side by side, tallest first-row height, with the stage's one word as a caption.
      // A 2 x 2 grid (sidebar, Now / ledger, Graph), each crop fitted inside its cell.
      const CELL_W = 1100;
      const CELL_H = 600;
      const GAP = 16;
      const CAPTION = 56;
      const tiles = await Promise.all(files.map((f) => sharp(f).resize({ width: CELL_W, height: CELL_H, fit: 'inside' }).png().toBuffer()));
      const width = CELL_W * 2 + GAP * 3;
      const height = CAPTION + CELL_H * 2 + GAP * 3;
      const names = ['Sidebar', 'Now', 'Ledger', 'Graph'];
      const caption = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${CAPTION}"><text x="${GAP}" y="38" font-family="Segoe UI, Arial, sans-serif" font-size="28" fill="#ffffff">Stage ${n + 1}: ${stage.group} -- ${names.join(' · ')}</text></svg>`);
      const overlays: { input: Buffer; left: number; top: number }[] = [{ input: caption, left: 0, top: 0 }];
      tiles.forEach((t, k) => overlays.push({ input: t, left: GAP + (k % 2) * (CELL_W + GAP), top: CAPTION + GAP + Math.floor(k / 2) * (CELL_H + GAP) }));
      const out = path.join(OUT_DIR, `stage-${n + 1}-${stage.name}.png`);
      await sharp({ create: { width, height, channels: 3, background: '#1e1e1e' } }).composite(overlays).png().toFile(out);
      console.log(`  Captured: ${path.basename(out)}`);
      console.log(`  Words at stage ${n + 1}: ${JSON.stringify(seen)}`);
    });
  }

  test('words: one group word per stage on every surface, none retired', function () {
    const problems: string[] = [];
    for (const stage of STAGES) {
      const seen = words[stage.name] ?? {};
      // The ledger's state bar counts open beads only: a Done bead has no segment there, so no word is expected.
      for (const surface of stage.group === 'Done' ? ['sidebar', 'now'] : ['sidebar', 'now', 'ledger']) {
        const got = seen[surface] ?? [];
        if (!got.some((w) => w.includes(stage.group))) {
          problems.push(`${stage.name}: ${surface} shows ${JSON.stringify(got)}, not "${stage.group}"`);
        }
      }
      if ((seen.graph ?? []).length === 0) {
        problems.push(`${stage.name}: graph shows no state label`);
      }
      for (const [surface, got] of Object.entries(seen)) {
        for (const w of got) {
          if (RETIRED.test(w.replace(/\s*\(\d+\)\s*$/, '').replace(/^\d+\s+/, ''))) {
            problems.push(`${stage.name}: ${surface} shows the retired word "${w}"`);
          }
        }
      }
    }
    fs.writeFileSync(path.join(OUT_DIR, 'words.json'), JSON.stringify({ bead: id, title, stages: words }, null, 2) + '\n');
    if (problems.length > 0) {
      throw new Error(problems.join('\n'));
    }
  });
});
