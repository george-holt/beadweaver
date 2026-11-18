import * as assert from 'assert';
import * as fs from 'fs';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;
import { PEEK_W, cardKeyAction, isInput, nextPeek, peekOnScreen, peekPlacement } from '../../../views/dispatchPeek';
import { restoreEpicCollapsed, restoreEpicColumnWidth } from '../../../views/epicColumn';
import { CARD_W } from '../../../views/dispatchGraphModel';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import { LIVE_SESSIONS, NOW, bead, syntheticIssues } from '../dispatch/model/fixture';

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PAGE = path.join(ROOT, 'webview', 'dispatch');
const files = (): string[] => fs.readdirSync(PAGE, { recursive: true }).map((f) => path.join(PAGE, String(f))).filter((f) => fs.statSync(f).isFile());
const css = () => fs.readFileSync(path.join(PAGE, 'dispatch.css'), 'utf8');

const NAMED = 'red|green|blue|yellow|orange|purple|pink|gray|grey|black|white|brown|cyan|magenta|gold|silver|navy|teal|lime|maroon|olive|aqua|fuchsia|indigo|violet|crimson|tomato|salmon|coral';

suite('the Dispatch page: colours come only from --vscode-* variables', () => {
  test('there is a page to check', () => {
    assert.ok(files().some((f) => f.endsWith('.tsx')) && files().some((f) => f.endsWith('.css')));
  });

  test('no file uses a hex, rgb, hsl, oklch, lab, lch or hwb colour, or a named colour', () => {
    for (const file of files()) {
      // Strip comments, and string contents that are not CSS values, only where they cannot hold a colour.
      const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      const where = path.relative(ROOT, file);
      assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(text), `${where}: hex colour`);
      assert.ok(!/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/.test(text), `${where}: colour function`);
      if (file.endsWith('.css')) {
        const value = new RegExp(`:[^;{}]*(?<![\\w-])(?:${NAMED})(?![\\w-])`, 'i');
        assert.ok(!value.test(text), `${where}: named colour in a declaration`);
      }
    }
  });

  test('every var() it reads is a --vscode-* variable or one the stylesheet defines itself', () => {
    const text = css();
    const own = new Set([...text.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    // Or one the page sets inline from TypeScript, as `'--name': ...` in a style object (bw-hgdz: the card's size).
    for (const file of files().filter((f) => f.endsWith('.tsx'))) {
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/'(--[\w-]+)'\s*:/g)) {
        own.add(m[1]);
      }
    }
    for (const m of text.matchAll(/var\(\s*(--[\w-]+)/g)) {
      assert.ok(m[1].startsWith('--vscode-') || own.has(m[1]), `${m[1]} is neither a theme variable nor defined here`);
    }
  });
});

suite('the Dispatch page: layout breakpoints', () => {
  test('two columns (epic list, centre taking the rest) with a splitter track between them (bw-reme.2), one below about 1100 px (the epic list, and the splitter, become a dropdown); no inspector column (bw-pqcq)', () => {
    const text = css();
    // Tracks at the top level: `minmax(0, 1fr)` is one track, whatever is inside its parentheses.
    const tracks = (re: RegExp) => re.exec(text)?.[1].replace(/\([^)]*\)/g, 'x').replace('!important', '').trim().split(/\s+/);
    const epicColumn = /\.cols\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*(\d+)px\s+\S+\s+minmax\(0, 1fr\);/.exec(text);
    assert.ok(epicColumn, 'a fallback epic column width, a splitter track, and the centre takes all the remaining width');
    // More room than the original 232 px, which truncated every epic title after two words (bw-rssg, user 2026-10-11).
    assert.ok(Number(epicColumn[1]) > 232, `the epic column is ${epicColumn[1]}px, not wider than 232px`);
    assert.strictEqual(tracks(/@media\s*\(max-width:\s*1100px\)\s*\{[^{}]*\.cols\s*\{[^}]*grid-template-columns:\s*([^;]+);/)?.length, 1);
    assert.doesNotMatch(text, /@media\s*\(max-width:\s*1400px\)/, 'no breakpoint drops an inspector any more');
    assert.doesNotMatch(text, /(^|\})\s*\.column\s*\{/, 'no inspector column rule');
    assert.match(text, /@media\s*\(max-width:\s*1100px\)[\s\S]*?\.epic-select\s*\{\s*display:\s*block/, 'the dropdown shows below 1100px');
    assert.match(text, /@media\s*\(max-width:\s*1100px\)[\s\S]*?\.col-splitter[^{}]*\{\s*display:\s*none/, 'the splitter hides with the epic list below 1100px');
  });

  test('the narrow single-column rule beats the inline column widths index.tsx sets, so the Graph is not squeezed into the 1px splitter track (bw-wnbc)', () => {
    const text = css();
    // bw-tzap.2: the .cols grid is EpicCols in components.tsx now.
    const tsx = fs.readFileSync(path.join(PAGE, 'components.tsx'), 'utf8');
    // An inline style outranks any stylesheet rule that is not !important. Below 1100px the epic list and splitter are
    // display:none, so the dropdown fell in the 400px track and the centre (the Graph) in the 1px one: a 1x403 canvas.
    assert.match(tsx, /class="cols"[^>]*style=\{\{\s*gridTemplateColumns/, 'components.tsx sets the .cols tracks inline');
    assert.match(
      text,
      /@media\s*\(max-width:\s*1100px\)\s*\{[^{}]*\.cols\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)\s*!important;/,
      'the narrow .cols rule is !important'
    );
  });

  test('bw-reme.9: the splitter paints a line at rest: its own box is not eaten by padding, so the line has width', () => {
    const text = css();
    const rule = /\.col-splitter\s*\{([^}]*)\}/.exec(text)?.[1] ?? '';
    assert.ok(rule, 'a .col-splitter rule exists');
    // bw-reme.2 gave it `width: 1px` plus 8px side padding and `background-clip: content-box`; under the page's global
    // `box-sizing: border-box` that leaves a content box of 0px, so the line was never painted at rest.
    assert.doesNotMatch(rule, /padding\s*:/, 'no padding on the element: padding larger than its 1px width leaves a 0px content box');
    assert.doesNotMatch(rule, /background-clip/, 'no content-box clip');
    assert.match(rule, /width:\s*[1-9]\d*px/, 'a non-zero width');
    assert.match(rule, /background:\s*var\(--(?:splitter|vscode-[\w-]+)\)/, 'the line is painted from a theme-derived colour');
    const splitterVar = /--splitter:\s*([^;]+);/.exec(text)?.[1] ?? '';
    assert.match(splitterVar, /var\(--vscode-foreground\)/, 'the resting line is derived from the foreground, so it keeps contrast in light, dark and high contrast');
  });

  test('bw-reme.9: a grip mark on the line is a shape cue (a bordered pill of dots), and the hit area is wider than the line', () => {
    const text = css();
    const grip = /\.col-splitter::after\s*\{([^}]*)\}/.exec(text)?.[1] ?? '';
    assert.match(grip, /border:\s*1px solid/, 'the grip has an outline, not just a fill');
    assert.match(grip, /radial-gradient/, 'the grip carries dots');
    assert.match(grip, /top:\s*50%/, 'the grip is centred on the line');
    const hit = /\.col-splitter::before\s*\{([^}]*)\}/.exec(text)?.[1] ?? '';
    assert.match(hit, /left:\s*-([6-9]|\d\d)px/, 'the invisible hit area extends at least 6px either side');
    assert.match(hit, /right:\s*-([6-9]|\d\d)px/);
  });

  test('bw-reme.9: hover, keyboard focus and an active drag draw a stronger line (wider, focus colour), not only a colour change', () => {
    const text = css();
    const strong = /\.col-splitter:hover[^{}]*\{([^}]*)\}/.exec(text);
    assert.ok(strong, 'a hover rule exists');
    assert.match(strong[0], /\.col-splitter:focus-visible/, 'focus-visible shares it');
    assert.match(strong[0], /\.col-splitter:active/, 'a drag (pointer held, captured) shares it');
    assert.match(strong[1], /box-shadow:[^;]*var\(--vscode-focusBorder\)/, 'a wider line via a shadow, in the focus colour');
    assert.match(strong[1], /background:\s*var\(--vscode-focusBorder\)/);
  });

  test('the epic-column splitter is a focusable separator wired to Left/Right (bw-reme.2)', () => {
    // bw-tzap.2: the element is in EpicCols (components.tsx), handed the page's handlers from index.tsx.
    const comps = fs.readFileSync(path.join(PAGE, 'components.tsx'), 'utf8');
    const tsx = fs.readFileSync(path.join(PAGE, 'index.tsx'), 'utf8');
    const i = comps.indexOf("'col-splitter collapsed'");
    assert.ok(i > 0, 'a .col-splitter element exists');
    const el = comps.slice(comps.lastIndexOf('<div', i), comps.indexOf('/>', i));
    assert.match(el, /role="separator"/);
    assert.match(el, /aria-valuenow=\{collapsed \? 0 : width\}/);
    assert.match(el, /tabIndex=\{0\}/);
    assert.match(el, /onKeyDown=\{splitter\.onKeyDown\}/);
    assert.match(tsx, /splitter=\{\{ onPointerDown: onSplitterPointerDown, onKeyDown: onSplitterKeyDown \}\}/);
    assert.match(tsx, /onSplitterKeyDown[\s\S]*?keyEpicColumn/, 'the key handler delegates to the pure key rule (Left/Right)');
  });
});

suite('the Dispatch page: screen-reader-only text stays hidden (bw-rssg)', () => {
  /** The stylesheets the dispatch bundle (entry webview/dispatch/index.tsx) imports, following its relative .tsx imports. */
  const bundleSheets = (): string[] => {
    const seen = new Set<string>();
    const sheets = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) {
        return;
      }
      seen.add(file);
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/^import\s+(?:[^'"]*\s+from\s+)?'(\.[^']+)';/gm)) {
        const target = path.resolve(path.dirname(file), m[1]);
        if (target.endsWith('.css')) {
          sheets.add(target);
        } else if (fs.existsSync(`${target}.tsx`)) {
          walk(`${target}.tsx`);
        }
      }
    };
    walk(path.join(PAGE, 'index.tsx'));
    return [...sheets];
  };

  test('the page uses sr-only, and a stylesheet its own bundle imports hides it', () => {
    const usesIt = ['index.tsx', 'components.tsx', 'graph.tsx', 'planner.tsx'].some((f) => /class(?:Name)?=["{`][^"}`]*\bsr-only\b/.test(fs.readFileSync(path.join(PAGE, f), 'utf8')));
    assert.ok(usesIt, 'the Dispatch page marks some text sr-only');
    const rule = bundleSheets()
      .map((f) => /(?:^|\})\s*\.sr-only\s*\{([^}]*)\}/m.exec(fs.readFileSync(f, 'utf8'))?.[1])
      .find((body) => body !== undefined);
    assert.ok(rule, `no stylesheet the dispatch bundle imports (${bundleSheets().map((f) => path.basename(f)).join(', ')}) defines .sr-only`);
    assert.match(rule, /position:\s*absolute/);
    assert.match(rule, /overflow:\s*hidden/);
  });
});

/** The rev-4 design tokens (design handoff README, "Design tokens"): role -> the --vscode-* variable it maps to. */
const TOKENS: Record<string, string> = {
  bg: 'editor-background',
  canvas: 'sideBar-background',
  surface: 'editorWidget-background',
  raised: 'editorHoverWidget-background',
  fg: 'foreground',
  mut: 'descriptionForeground',
  bd: 'panel-border',
  bd2: 'widget-border',
  blue: 'charts-blue',
  red: 'charts-red',
  green: 'charts-green',
  yellow: 'charts-yellow',
  grey: 'disabledForeground',
  button: 'button-background',
  'button-secondary': 'button-secondaryBackground',
  'button-secondary-fg': 'button-secondaryForeground',
};

suite('the Dispatch page and strip: rev-4 design tokens', () => {
  for (const sheet of ['dispatch.css', 'strip.css']) {
    test(`${sheet} maps every token role to its theme variable, plus type, radii and spacing`, () => {
      const text = fs.readFileSync(path.join(PAGE, sheet), 'utf8');
      for (const [role, variable] of Object.entries(TOKENS)) {
        assert.ok(new RegExp(String.raw`--${role}:\s*var\(--vscode-${variable}[,)]`).test(text), `${sheet}: --${role} is not mapped to --vscode-${variable}`);
      }
      // bw-tzap.3: --edge is no longer the faint indent-guide colour; it is derived from the foreground so lines and group
      // borders reach 3:1 (npm run demo:dispatch-contrast measures it in a real window).
      assert.ok(/--edge:\s*color-mix\(in srgb,\s*var\(--vscode-foreground\)/.test(text), `${sheet}: --edge is derived from --vscode-foreground`);
      for (const name of ['--fs-meta', '--fs-body', '--fs-title', '--fw-regular', '--fw-semibold', '--r-card', '--r-chip', '--r-band', '--r-popover', '--r-button', '--r-menu-item', '--gap-card', '--pad-panel']) {
        assert.ok(new RegExp(`${name}:`).test(text), `${sheet}: ${name} is not defined`);
      }
      assert.ok(/font-variant-numeric:\s*tabular-nums/.test(text), `${sheet}: tabular-nums`);
    });

    test(`${sheet} imports nothing for icons: the codicon stylesheet is linked by the page HTML`, () => {
      assert.ok(!/@import/.test(fs.readFileSync(path.join(PAGE, sheet), 'utf8')));
    });
  }
});

suite('the codicon font ships with the webviews', () => {
  const dist = path.join(ROOT, 'dist', 'webview');
  test('the build copies codicon.css and the font next to the page scripts', () => {
    assert.ok(fs.existsSync(path.join(dist, 'codicon.css')), 'dist/webview/codicon.css');
    assert.ok(fs.existsSync(path.join(dist, 'codicon.ttf')), 'dist/webview/codicon.ttf');
    assert.ok(/url\(["']?\.\/codicon\.ttf/.test(fs.readFileSync(path.join(dist, 'codicon.css'), 'utf8')), 'the @font-face points at the copied font');
  });

  for (const [name, file] of [['dispatch panel', 'dispatchPanel.ts'], ['sidebar strip', 'dispatchStrip.ts']]) {
    test(`the ${name} page links codicon.css and allows the font under its CSP`, () => {
      const src = fs.readFileSync(path.join(ROOT, 'src', 'views', file), 'utf8');
      assert.ok(src.includes("asset('codicon.css')"), 'links codicon.css');
      assert.ok(/font-src \$\{web\.cspSource\}/.test(src), 'font-src allows the webview resource origin');
    });
  }
});

suite('the Dispatch graph: keys on the hovered or focused card (bw-vczt.7, rev-4 §3)', () => {
  const ready = { state: 'ready' };
  const none = { inInput: false, mods: false };

  test('S slings a ready bead, and nothing else', () => {
    assert.strictEqual(cardKeyAction('s', { ...none, card: ready }), 'sling');
    assert.strictEqual(cardKeyAction('S', { ...none, card: ready }), 'sling');
    // bw-vddu: a waiting (blocked) bead slings too -- the launcher queues it behind its blockers.
    assert.strictEqual(cardKeyAction('s', { ...none, card: { state: 'waiting' } }), 'sling');
    for (const state of ['in-session', 'queued', 'gated', 'deferred', 'awaiting-merge', 'done']) {
      assert.strictEqual(cardKeyAction('s', { ...none, card: { state } }), undefined, state);
    }
    assert.strictEqual(cardKeyAction('s', none), undefined, 'no card under the pointer or focused');
  });

  test('Space toggles Peek on the card; with no card it only closes an open Peek', () => {
    assert.strictEqual(cardKeyAction(' ', { ...none, card: ready }), 'togglePeek');
    assert.strictEqual(cardKeyAction(' ', none), undefined);
    assert.strictEqual(cardKeyAction(' ', { ...none, peekOpen: true }), 'close');
  });

  test('Enter opens the bead; Esc closes', () => {
    assert.strictEqual(cardKeyAction('Enter', { ...none, card: ready }), 'open');
    assert.strictEqual(cardKeyAction('Enter', none), undefined);
    assert.strictEqual(cardKeyAction('Escape', { ...none, card: ready }), 'close');
    assert.strictEqual(cardKeyAction('Escape', none), 'close');
  });

  test('all four are inert while focus is in an input, or with a modifier held (Ctrl+S stays Save)', () => {
    for (const key of ['s', ' ', 'Enter', 'Escape']) {
      assert.strictEqual(cardKeyAction(key, { inInput: true, mods: false, card: ready, peekOpen: true }), undefined, `${key} in an input`);
      assert.strictEqual(cardKeyAction(key, { inInput: false, mods: true, card: ready, peekOpen: true }), undefined, `${key} with a modifier`);
    }
  });

  test('an input is a text field, a textarea, a select, a checkbox or anything contenteditable; a card button is not', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      assert.ok(isInput({ tagName, isContentEditable: false }), tagName);
    }
    assert.ok(isInput({ tagName: 'DIV', isContentEditable: true }));
    assert.ok(!isInput({ tagName: 'BUTTON', isContentEditable: false }));
    assert.ok(!isInput(null));
  });
});

suite('the Dispatch graph: Peek opens and closes (bw-vczt.7, rev-4 §3)', () => {
  test('Space toggles it: opens on the card, closes when it is that card, moves when it is another', () => {
    assert.strictEqual(nextPeek(undefined, { type: 'space', id: 'a' }), 'a');
    assert.strictEqual(nextPeek('a', { type: 'space', id: 'a' }), undefined);
    assert.strictEqual(nextPeek('a', { type: 'space', id: 'b' }), 'b');
  });

  test('a click (select), a double-click and Peek in the menu open it', () => {
    for (const type of ['select', 'doubleClick', 'menu'] as const) {
      assert.strictEqual(nextPeek(undefined, { type, id: 'a' }), 'a', type);
      assert.strictEqual(nextPeek('b', { type, id: 'a' }), 'a', type);
      assert.strictEqual(nextPeek('a', { type, id: 'a' }), 'a', `${type} never closes it`);
    }
  });

  test('Esc, the close button and a click outside close it', () => {
    for (const type of ['escape', 'closeButton', 'outsideClick'] as const) {
      assert.strictEqual(nextPeek('a', { type }), undefined, type);
      assert.strictEqual(nextPeek(undefined, { type }), undefined, type);
    }
  });
});

suite('the Dispatch graph: where Peek goes (bw-vczt.7, rev-4 §3)', () => {
  const canvas = { w: 4000, h: 1200 };

  // bw-hgdz: rev-4's rule at the 2x canvas -- the card is CARD_W (416) wide, the gap 16, the side switch at 1120.
  test('beside the card: x = card.x + CARD_W + 16 when card.x < 1120 (left of the Later column), else card.x - 340 - 16; y = card.y - 16', () => {
    assert.strictEqual(CARD_W, 416);
    assert.deepStrictEqual(peekPlacement({ x: 100, y: 300 }, canvas, 200), { side: 'right', x: 532, y: 284 });
    assert.deepStrictEqual(peekPlacement({ x: 1119, y: 300 }, canvas, 200), { side: 'right', x: 1551, y: 284 });
    assert.deepStrictEqual(peekPlacement({ x: 1120, y: 300 }, canvas, 200), { side: 'left', x: 764, y: 284 });
    assert.deepStrictEqual(peekPlacement({ x: 2800, y: 300 }, canvas, 200), { side: 'left', x: 2444, y: 284 });
  });

  test('a card left of the switch opens Peek to its right, one past it to its left -- never over the card', () => {
    for (const x of [32, 476, 1048, 1620, 2400]) {
      const p = peekPlacement({ x, y: 300 }, canvas, 200);
      assert.strictEqual(p.side, x < 1120 ? 'right' : 'left', `card at x ${x}`);
      assert.ok(p.side === 'right' ? p.x >= x + CARD_W : p.x + PEEK_W <= x, `card at x ${x}: Peek clears the card`);
    }
  });

  test('clamped to the canvas on every edge', () => {
    assert.strictEqual(peekPlacement({ x: 100, y: 4 }, canvas, 200).y, 0, 'top');
    assert.strictEqual(peekPlacement({ x: 100, y: 1100 }, canvas, 200).y, 1000, 'bottom: canvas.h - peek height');
    assert.strictEqual(peekPlacement({ x: 100, y: 300 }, { w: 500, h: 1200 }, 200).x, 160, 'right: canvas.w - 340');
    assert.strictEqual(peekPlacement({ x: 1200, y: 300 }, canvas, 200).x, 844);
    assert.strictEqual(peekPlacement({ x: 1120, y: 300 }, { w: 300, h: 1200 }, 200).x, 0, 'left: never negative');
  });

  test('on screen it keeps its 340 px and stays beside the card at any zoom: the edge facing the card goes through the camera', () => {
    const cam = { x: 10, y: 20, scale: 0.5 };
    const view = { w: 1600, h: 900 };
    // Right of a card at canvas x 100: its left edge is canvas 532, so screen 10 + 532 * 0.5.
    assert.deepStrictEqual(peekOnScreen(cam, peekPlacement({ x: 100, y: 300 }, canvas, 200), 200, view), { x: 276, y: 162 });
    // Left of a card at canvas x 2800: its right edge is canvas 2444 + 340, so screen 10 + 2784 * 0.5 - 340.
    assert.deepStrictEqual(peekOnScreen(cam, peekPlacement({ x: 2800, y: 300 }, canvas, 200), 200, view), { x: 1062, y: 162 });
    // At scale 1 with no pan it is the canvas rule itself.
    assert.deepStrictEqual(peekOnScreen({ x: 0, y: 0, scale: 1 }, { side: 'left', x: 1052, y: 292 }, 200, view), { x: 1052, y: 292 });
  });

  test('on screen it is clamped inside the viewport', () => {
    assert.deepStrictEqual(peekOnScreen({ x: -500, y: -500, scale: 1 }, { side: 'right', x: 316, y: 292 }, 200, { w: 1600, h: 900 }), { x: 0, y: 0 });
    assert.deepStrictEqual(peekOnScreen({ x: 1200, y: 900, scale: 1 }, { side: 'right', x: 316, y: 292 }, 200, { w: 1600, h: 900 }), { x: 1260, y: 700 });
  });
});

suite('the Dispatch page: layout pass (bw-reme.1)', () => {
  const src = (f: string) => fs.readFileSync(path.join(PAGE, f), 'utf8');
  /** The declaration blocks of every rule whose selector list names `.title` as a whole class. */
  const titleRules = (): string[] => [...css().replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /(^|[\s,>])(\.row\s+|\.epic\s+)?\.title(?![\w-])/.test(m[1])).map((m) => m[2]);

  test('bw-reme.1: the bead row title and the epic title wrap (no nowrap, no ellipsis on .title)', () => {
    const rules = titleRules();
    assert.ok(rules.length > 0, 'a .title rule exists');
    for (const r of rules) {
      assert.doesNotMatch(r, /white-space:\s*nowrap/);
      assert.doesNotMatch(r, /text-overflow:\s*ellipsis/);
    }
  });

  test('bw-reme.1: the epic row shows its priority and has no rank element', () => {
    const tsx = src('components.tsx');
    const row = tsx.slice(tsx.indexOf('class={`epic stripe-'), tsx.indexOf('class="epic-filter"'));
    assert.ok(row.length > 0, 'found the epic row markup');
    assert.doesNotMatch(row, /class="rank"/);
    assert.match(row, /P\{e\.priority\}/);
  });

  test('bw-hanx: an epic row click navigates (focuses), never spotlights', () => {
    const tsx = src('components.tsx');
    const i = tsx.indexOf('class={`epic stripe-');
    const btn = tsx.slice(i, tsx.indexOf('</button>', i));
    assert.match(btn, /onClick=\{\(\) => onFocus\(e\.id\)\}/);
    assert.doesNotMatch(btn, /onSpotlight/);
  });

  test('bw-hanx: the filter button spotlights, is a real labelled button, and the arrow button is gone', () => {
    const tsx = src('components.tsx');
    const i = tsx.indexOf('class="epic-filter"');
    assert.ok(i > 0, 'the epic row has a filter button');
    const btn = tsx.slice(i, tsx.indexOf('</button>', i));
    assert.match(btn, /onSpotlight\(/);
    assert.match(btn, /aria-label=\{`Spotlight \$\{e\.id\} in the graph`\}/);
    assert.match(btn, /title="Spotlight this epic in the graph"/);
    assert.match(btn, /codicon-filter/);
    assert.doesNotMatch(btn, /tabindex/i);
    assert.doesNotMatch(tsx, /epic-open|codicon-arrow-/);
    assert.doesNotMatch(css(), /\.epic-open/);
  });

  test('bw-reme.1: Graph comes before Beads in the centre toggle, and the centre defaults to graph (grown to five views, bw-uczr.3)', () => {
    const idx = src('index.tsx');
    // bw-rdad: the toggle is now the top tab bar, built from DISPATCH_TAB_LIST (Now + CENTRE_VIEWS); the saved choice is restored on the host through restoreTab.
    assert.match(idx, /DISPATCH_TAB_LIST\.map\(/, 'the tabs are built from DISPATCH_TAB_LIST');
    assert.match(idx, /useState<DispatchTab>\('now'\)/);
  });

  test('bw-reme.1: Go to bead is an icon button with the search codicon and "Go to bead" as its name and title (no shortcut, bw-hkwm)', () => {
    const tsx = src('components.tsx');
    const i = tsx.indexOf('class="go-to-bead');
    const btn = tsx.slice(i, tsx.indexOf('</button>', i));
    assert.match(btn, /aria-label="Go to bead"/);
    assert.match(btn, /title="Go to bead"/);
    assert.match(btn, /codicon-search/);
    assert.doesNotMatch(btn, /Go to Bead…\s*$/m);
  });

  test('bw-hkwm: a shortcut Go to bead advertises is one package.json binds to beadweaver.showBead', () => {
    const tsx = src('components.tsx');
    const i = tsx.indexOf('class="go-to-bead');
    const btn = tsx.slice(i, tsx.indexOf('</button>', i));
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const bound = ((pkg.contributes?.keybindings ?? []) as { command: string; key?: string }[])
      .filter((k) => k.command === 'beadweaver.showBead').map((k) => (k.key ?? '').toLowerCase());
    for (const attr of ['aria-label', 'title']) {
      const value = new RegExp(`${attr}="([^"]*)"`).exec(btn)?.[1] ?? '';
      const shortcut = /\((?:Ctrl|Alt|Shift|Cmd)\+[^)]*\)/i.exec(value)?.[0].slice(1, -1);
      if (shortcut) assert.ok(bound.includes(shortcut.toLowerCase()), `${attr} advertises ${shortcut}, which package.json does not bind to beadweaver.showBead`);
    }
  });
});

suite('the Dispatch page: epic list grouped by priority with a drag handle (bw-reme.6)', () => {
  const src = (f: string) => fs.readFileSync(path.join(PAGE, f), 'utf8');

  test('no up/down reorder buttons remain', () => {
    const tsx = src('components.tsx');
    assert.doesNotMatch(tsx, /class="up"/);
    assert.doesNotMatch(tsx, /class="down"/);
    assert.doesNotMatch(tsx, /Move \$\{e\.id\} up/);
    assert.doesNotMatch(tsx, /Move \$\{e\.id\} down/);
  });

  test('each epic row has a handle that is the drag source, with an accessible name', () => {
    const tsx = src('components.tsx');
    const i = tsx.indexOf('class="epic-reorder"');
    assert.ok(i >= 0, 'found the epic-reorder wrapper');
    const reorder = tsx.slice(i, tsx.indexOf('</div>', i));
    assert.match(reorder, /class="handle"/);
    const handleStart = reorder.indexOf('class="handle"');
    const handle = reorder.slice(0, reorder.indexOf('</button>', handleStart));
    assert.match(handle, /draggable/);
    assert.match(handle, /aria-label=\{`Move \$\{e\.id\}/);
  });

  test('bw-kkqa.1: the epic list is one list in stack-rank order, no priority-band groups', () => {
    const tsx = src('components.tsx');
    assert.doesNotMatch(tsx, /EPIC_PRIORITIES/);
    assert.doesNotMatch(tsx, /epic-group-head/);
    assert.match(tsx, /epics\.map\(\(e\) => \(\s*<li/);
  });

  test('bw-kkqa.1: a drop names the moved epic\'s neighbours, and posts a reorder message, not a priority', () => {
    const tsx = src('components.tsx');
    assert.match(tsx, /dropNeighbours\(ev\.clientY/);
    assert.match(src('index.tsx'), /type: 'reorder', id, \.\.\.to/);
    assert.doesNotMatch(src('index.tsx'), /reorderEpics/);
  });

  test('Alt+Up/Down on the handle is wired to the pure key-neighbours function', () => {
    const tsx = src('components.tsx');
    assert.match(tsx, /keyNeighbours\(/);
    assert.match(tsx, /onKeyDown=\{.*onHandleKeyDown/);
  });

  test('bw-kkqa.1: a bead row in the list has its own handle, only when the bead has an epic', () => {
    const tsx = src('components.tsx');
    assert.match(tsx, /\{b\.epicId !== undefined && \(\s*<button\s+class="handle"/);
    assert.match(src('index.tsx'), /onReorder=\{\(id, to\) => vscode\.postMessage\(\{ type: 'reorder', id, \.\.\.to \}\)\}/);
  });

  test('bw-reme.8: the drag handle is a child of the epic row (inside its border box), before the card body, not a detached sibling', () => {
    const tsx = src('components.tsx');
    const rowStart = tsx.indexOf('class={`epic-row');
    const rowEnd = tsx.indexOf('</li>', rowStart);
    const row = tsx.slice(rowStart, rowEnd);
    assert.ok(rowStart > 0 && rowEnd > rowStart, 'found the epic-row <li>');
    assert.ok(row.indexOf('class="handle"') > 0, 'the handle is inside the <li class="epic-row">');
    assert.ok(row.indexOf('class="handle"') < row.indexOf('class="epic-body"'), 'the handle is on the left, before the body');
    assert.match(row.slice(0, row.indexOf('>')), /stripe-\$\{e\.stripe\}/, 'the row itself carries the stripe, since the row is the card');
    assert.doesNotMatch(row, /codicon-kebab-vertical/, 'the grip is drawn by the stylesheet (two columns of three dots), not a single-column codicon');
  });

  test('bw-reme.8: the epic row is the card (border, radius, left stripe) and the handle inside it has no border of its own', () => {
    const text = css();
    const rowRule = /\.epic-row\s*\{([^}]*)\}/.exec(text)?.[1] ?? '';
    assert.match(rowRule, /border:\s*1px solid var\(--line\)/, 'the row draws the card border');
    assert.match(rowRule, /border-left-width:\s*4px/, 'the row draws the stripe edge');
    assert.match(rowRule, /border-radius/);
    const handleRule = /\.handle\s*\{([^}]*)\}/.exec(text)?.[1] ?? '';
    assert.match(handleRule, /border:\s*(none|0)/, 'the grip is not a bordered button');
    const gripRule = /\.handle \.grip\s*\{([^}]*)\}/.exec(text)?.[1] ?? '';
    assert.match(gripRule, /radial-gradient/, 'the grip is a grid of dots');
    assert.match(gripRule, /var\(--(?:vscode-|muted)/, 'the dots take a theme colour');
    assert.match(gripRule, /width:\s*10px[\s\S]*height:\s*15px|height:\s*15px[\s\S]*width:\s*10px/, 'a 10x15 box of 5px cells is two columns of three dots');
    assert.match(handleRule, /min-width:\s*(1[6-9]|[2-9]\d)px/, 'the hit area stays comfortably wide');
    // bw-reme.12: lighter at rest (a mix of the muted colour, not the plain colour), a notch smaller dot, same pitch/footprint.
    assert.match(gripRule, /color-mix\(in srgb,\s*var\(--muted\)\s*\d+%,\s*transparent\)\s+1\.1px/, 'the resting dots are a color-mix of --muted at radius 1.1px');
    assert.doesNotMatch(gripRule, /var\(--muted\)\s+1\.3px/, 'not the plain muted colour at the old radius');
    assert.match(gripRule, /background-size:\s*5px 5px/, 'the 5px pitch is unchanged');
    const hoverRule = /\.handle:hover \.grip,\s*\.handle:focus-visible \.grip\s*\{([^}]*)\}/.exec(text)?.[1] ?? '';
    assert.match(hoverRule, /var\(--vscode-foreground\) 1\.3px/, 'hover and focus keep the full-strength foreground at the old radius');
    assert.doesNotMatch(text, /\.epic-row\s+\.epic\s*\{[^}]*border-left/, 'the button no longer draws the stripe');
  });

  test('the drop target is marked by more than colour alone (a dashed outline, not just a colour change)', () => {
    const rule = /\.epic-group-head\.drop-target\s*\{([^}]*)\}/.exec(css())?.[1];
    assert.ok(rule, '.epic-group-head.drop-target rule exists');
    assert.match(rule, /dashed/);
  });
});

suite('the Dispatch page: one 7-state bar replaces the legend chips (bw-reme.3)', () => {
  const src = (f: string) => fs.readFileSync(path.join(PAGE, f), 'utf8');

  test('each segment is a button wired to pin its own group on click and to hover/focus-preview it', () => {
    const tsx = src('stateBar.tsx');
    const i = tsx.indexOf('{visible.map((s) =>');
    const seg = tsx.slice(i, tsx.indexOf('</button>', i));
    assert.match(seg, /<button/, 'a segment is a button');
    assert.match(seg, /onClick=\{\(\)\s*=>\s*onPin\(s\.group\)\}/, 'click pins its own group');
    assert.match(seg, /onMouseEnter=\{\(\)\s*=>\s*onHover\(s\.group\)\}/, 'mouse-enter previews its own group');
    assert.match(seg, /onMouseLeave=\{\(\)\s*=>\s*onHover\(undefined\)\}/, 'mouse-leave clears the preview');
    assert.match(seg, /onFocus=\{\(\)\s*=>\s*onHover\(s\.group\)\}/, 'focus previews its own group');
    assert.match(seg, /onBlur=\{\(\)\s*=>\s*onHover\(undefined\)\}/, 'blur clears the preview');
  });

  test('zero-count segments are left out of the bar, so they take no width', () => {
    const tsx = src('stateBar.tsx');
    assert.match(tsx, /const visible = segments\.filter\(\(s\) => s\.count > 0\)/);
    assert.match(tsx, /\{visible\.map/);
  });

  test('no legend-chip markup remains in the webview', () => {
    for (const f of ['components.tsx', 'index.tsx', 'stateBar.tsx']) {
      assert.doesNotMatch(src(f), /legend-chip/, f);
    }
    assert.doesNotMatch(css(), /\.legend-chip/);
  });

  test('the ledger row renders the shared StateBar component instead of mapping chips itself', () => {
    const tsx = src('components.tsx');
    assert.match(tsx, /<StateBar\s+segments=\{stateBar\}/);
    assert.doesNotMatch(tsx, /CHIP_ICON/);
  });

  test('the label-fit decision (count + word; icon, colour and position always show) is a pure function, not a DOM measurement', () => {
    const model = fs.readFileSync(path.join(ROOT, 'src', 'views', 'dispatchPanelModel.ts'), 'utf8');
    assert.match(model, /export function stateBarLabelsFit\(/);
    const bar = src('stateBar.tsx');
    assert.match(bar, /stateBarLabelsFit\(width, segments\)/);
    assert.match(bar, /ResizeObserver/, 'the component measures its own width to feed the pure function');
  });
});

suite('the Dispatch page: epic rows carry a mini 7-state bar (bw-reme.5)', () => {
  const src = (f: string) => fs.readFileSync(path.join(PAGE, f), 'utf8');
  const picker = () => {
    const tsx = src('components.tsx');
    const i = tsx.indexOf('export function EpicPicker');
    return tsx.slice(i, tsx.indexOf('const GROUPS', i));
  };

  test('bw-reme.5: the epic row renders the shared StateBar from its stateBar counts', () => {
    assert.match(picker(), /<StateBar[^>]*segments=\{e\.stateBar\}/);
  });

  test('bw-reme.5: the four count spans are gone from the epic row', () => {
    const p = picker();
    for (const old of ['count-need', 'count-system', 'count-yours', 'count-ready', 'e.needYou', 'e.systemQueue']) {
      assert.ok(!p.includes(old), old);
    }
    assert.doesNotMatch(css(), /\.count-(need|system|yours|ready)/);
  });

  test('bw-reme.5: the bar is not nested inside the epic button (a button in a button is invalid)', () => {
    const p = picker();
    const open = p.indexOf('class={`epic stripe-');
    const close = p.indexOf('</button>', open);
    assert.ok(!p.slice(open, close).includes('<StateBar'));
  });
});

suite('the Dispatch page: pending sling marks the webview state synchronously, before any host round trip (bw-xuhh AC1/AC3)', () => {
  const src = (f: string) => fs.readFileSync(path.join(PAGE, f), 'utf8');
  /** The text of a `const <name> = (...) => { ... };` arrow function, found by its declaration and the next top-level `};`. */
  const fn = (text: string, name: string) => {
    const start = text.indexOf(`const ${name} = `);
    assert.ok(start >= 0, `no \`const ${name} = \` found`);
    const end = text.indexOf('\n  };', start);
    assert.ok(end > start, `no closing "};" found for const ${name}`);
    return text.slice(start, end);
  };

  test('index.tsx: sling() marks pending and guards a repeat before it ever posts to the host', () => {
    const body = fn(src('index.tsx'), 'sling');
    assert.doesNotMatch(body, /\bawait\b/, 'no await stands between the click and the pending mark: it is synchronous');
    assert.ok(body.indexOf('isPending(pending, id)') < body.indexOf('markPending(p, id)'), 'checks isPending (the no-op guard, AC3) before marking pending');
    assert.ok(body.indexOf('markPending(p, id)') < body.indexOf("postMessage({ type: 'sling'"), 'marks pending before the postMessage to the host (AC1)');
  });

  test("index.tsx: a pending sling resolves against sling's own from-states, so one on a waiting bead survives the next model (bw-vddu)", () => {
    assert.match(src('index.tsx'), /resolvePending\(p, m\.view\.beads, PENDING_FROM_STATES\.sling\)/);
  });

  test("index.tsx: BeadGraph and BeadList both receive index.tsx's own sling (never a raw postMessage) as their sling handler", () => {
    const tsx = src('index.tsx');
    assert.doesNotMatch(tsx, /onSling=\{\(id\) => vscode\.postMessage/, 'the graph no longer posts sling directly; it goes through the pending-marking wrapper');
    assert.match(tsx, /onSling=\{sling\}/);
    assert.match(tsx, /onAction=\{\(kind, id\) => \(kind === 'sling' \? sling\(id\)/);
  });

  test('planner/index.tsx: onSling() marks every batch id pending and guards an in-flight batch before it posts', () => {
    const body = fn(fs.readFileSync(path.join(ROOT, 'webview', 'planner', 'index.tsx'), 'utf8'), 'onSling');
    assert.doesNotMatch(body, /\bawait\b/);
    assert.ok(body.indexOf('batchIds.length > 0') < body.indexOf('setBatchIds(ids)'));
    assert.ok(body.indexOf('setBatchIds(ids)') < body.indexOf("postMessage({ type: 'slingBatch'"));
  });

  test('every pending surface carries an aria-live polite region (AC7) and a non-colour pending cue (AC2)', () => {
    // The sidebar strip is no longer a pending surface: bw-zqwg removed its Start button.
    assert.match(src('index.tsx'), /role="status" aria-live="polite"/, 'index.tsx has no aria-live region');
    assert.match(fs.readFileSync(path.join(ROOT, 'webview', 'planner', 'index.tsx'), 'utf8'), /role="status" aria-live="polite"/);
    // The word, never colour alone: "Slinging…"/phase text renders in the pending state, and a dashed border (a
    // shape, not a colour) is the CSS cue; dispatch.css suppresses the spin animation under prefers-reduced-motion
    // (reusing the project's existing .codicon.spin rule).
    assert.match(css(), /\.card\.pending-sling\s*\{[^}]*border-style:\s*dashed/);
    assert.match(css(), /@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*\.codicon\.spin\s*\{\s*animation:\s*none/);
  });
});

suite('the dispatcher ledger: no Sessions used/limit chip (bw-hxxz)', () => {
  const src = (f: string) => fs.readFileSync(path.join(PAGE, f), 'utf8');

  test('LedgerRow renders no "Sessions" label or icon, and takes no `sessions` prop any more', () => {
    const tsx = src('components.tsx');
    assert.doesNotMatch(tsx, /<span>Sessions<\/span>/);
    assert.doesNotMatch(tsx, /codicon-server-process/);
    assert.doesNotMatch(tsx, /\bsessions\b/, 'no remaining reference to a sessions prop or field');
  });

  test('the count-chip renders only when there are pools, wrapping every pool entry and nothing else', () => {
    const tsx = src('components.tsx');
    const i = tsx.indexOf('class="count-chip"');
    assert.ok(i > 0, 'found the count-chip element');
    const guardStart = tsx.lastIndexOf('{pools.length > 0 && (', i);
    assert.ok(guardStart > 0 && guardStart < i, 'the count-chip is gated on pools.length > 0, so it never renders with no pools');
  });

  test('index.tsx no longer passes a `sessions` prop to LedgerRow', () => {
    const tsx = src('index.tsx');
    assert.doesNotMatch(tsx, /sessions=\{view\.sessions\}/);
  });

  test('DispatchView carries no `sessions` field: nothing built it to read any more', () => {
    const model = fs.readFileSync(path.join(ROOT, 'src', 'views', 'dispatchPanelModel.ts'), 'utf8');
    assert.doesNotMatch(model, /sessions:\s*\{\s*used:\s*number;\s*limit:\s*number\s*\}/);
  });
});

/**
 * Compiles `components.tsx` to an in-memory CommonJS module and loads it, resolving bare imports
 * (preact, preact/hooks) from the repo's real node_modules -- the same approach beadweaverMark.test.ts
 * uses for BeadweaverMark.tsx, since webview/ sits outside this program's `rootDir` (src/) and a static
 * `import` of it would fail tsc with TS6059.
 */
function loadComponents(file = 'components.tsx'): any {
  const entryFile = path.join(PAGE, file);
  const result = esbuildLib.buildSync({
    entryPoints: [entryFile],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    external: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  const mod = new Module(entryFile, undefined);
  mod.filename = entryFile;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(entryFile));
  // dependencyLayoutLoader.ts reads `document.currentScript` at load; a bare stub lets depGraph.tsx load in node.
  const g = globalThis as any;
  const hadDocument = 'document' in g;
  if (!hadDocument) g.document = { currentScript: null };
  try {
    (mod as any)._compile(code, entryFile);
  } finally {
    if (!hadDocument) delete g.document;
  }
  return mod.exports;
}

suite('the Dispatch header: no lockup row, the space goes to the work (bw-tzap.1)', () => {
  test('header.top renders no .lockup, no .wordmark and no "BeadWeaver" text, only the ledger row', () => {
    const tsx = fs.readFileSync(path.join(PAGE, 'index.tsx'), 'utf8');
    const header = /<header class="top">([\s\S]*?)<\/header>/.exec(tsx)?.[1];
    assert.ok(header, 'premise: index.tsx has a <header class="top">');
    assert.doesNotMatch(header, /HeaderLockup|BeadweaverMark/, 'no lockup component in the header');
    assert.match(header.trim(), /^<LedgerRow\b/, 'the ledger row leads the header');
    const { LedgerRow } = loadComponents();
    const props = { stateBar: [], capacityMeters: [], pools: [], canSling: false, epicPinned: false, onPin() {}, onHover() {}, onClear() {}, onSling() {}, onGoTo() {}, onCreateIssue() {} };
    const html = render(h('header', { class: 'top' }, h(LedgerRow, props))) as string;
    assert.ok(html.startsWith('<header class="top"><div class="ledger"'), `premise: the header rendered: ${html.slice(0, 80)}`);
    assert.doesNotMatch(html, /class="lockup"|class="wordmark"|BeadWeaver/);
  });

  test('components.tsx exports no HeaderLockup and the stylesheet keeps no .lockup or .wordmark rule', () => {
    assert.strictEqual(loadComponents().HeaderLockup, undefined);
    assert.doesNotMatch(css(), /\.lockup\b|\.wordmark\b/);
  });
});

suite('the Dispatch epic column: no Reset to suggested, no Toggle Ranking Mode (bw-tzap.1)', () => {
  const { EpicPicker } = loadComponents();
  const view = buildDispatchView(deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 }), undefined, undefined);

  test('the epic picker renders its epics but no .reset-order, no .toggle-ranking-mode and no .epic-list-head row', () => {
    assert.ok(view.epics.length > 0, 'premise: the fixture has epics');
    const html = render(h(EpicPicker, { epics: view.epics, spotlighting: false, onFocus() {}, onSpotlight() {}, onReorder() {}, onPin() {}, onHover() {} })) as string;
    assert.match(html, /class="epic-list"/, 'premise: the epic list rendered');
    assert.doesNotMatch(html, /reset-order|Reset to suggested/);
    assert.doesNotMatch(html, /toggle-ranking-mode|Toggle Ranking Mode/);
    assert.doesNotMatch(html, /epic-list-head/);
  });

  test('index.tsx posts neither resetEpicOrder nor toggleRankingMode, and the stylesheet drops their rules', () => {
    const tsx = fs.readFileSync(path.join(PAGE, 'index.tsx'), 'utf8');
    assert.doesNotMatch(tsx, /resetEpicOrder|toggleRankingMode/);
    assert.doesNotMatch(css(), /\.reset-order|\.toggle-ranking-mode|\.epic-list-head/);
  });
});

suite('epic column collapse (bw-tzap.2)', () => {
  const { EpicCols } = loadComponents();
  const noop = () => undefined;
  const view = buildDispatchView(deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 }), undefined, undefined);
  const picker = { epics: view.epics, spotlighting: false, onFocus: noop, onSpotlight: noop, onReorder: noop, onPin: noop, onHover: noop };

  /** The page's own state for this column, driven the way index.tsx drives it: a persisted blob in, controlled props out. */
  const draw = (saved: { epicColWidth?: number; epicColCollapsed?: boolean }) => {
    const props = {
      collapsed: restoreEpicCollapsed(saved.epicColCollapsed),
      width: restoreEpicColumnWidth(saved.epicColWidth, 1600),
      picker,
      splitter: { onPointerDown: noop, onKeyDown: noop },
    };
    return { props, html: render(h(EpicCols, props, h('div', { class: 'centre' }))) as string };
  };
  /** Every element vnode in `EpicCols`'s own output (components inside it, such as the picker, are not expanded). */
  const walk = (node: any, out: any[] = []): any[] => {
    if (node && typeof node === 'object') {
      if (Array.isArray(node)) {
        node.forEach((n) => walk(n, out));
      } else if (typeof node.type === 'string') {
        out.push(node);
        walk(node.props?.children, out);
      }
    }
    return out;
  };
  const buttons = (props: any) => walk(EpicCols({ ...props, children: undefined })).filter((n) => n.type === 'button');
  const tracks = (html: string) => /<div class="cols"[^>]*style="grid-template-columns:\s*([^";]*)/.exec(html)?.[1].trim();

  test('collapsed: no epic list, but the focusable separator stays as the first grid track; open, it has the column width as aria-valuenow', () => {
    const open = draw({});
    assert.match(open.html, /class="epic-list"/);
    assert.match(open.html, /class="col-splitter"[^>]*role="separator"|role="separator"[^>]*class="col-splitter"/);
    assert.match(open.html, /aria-valuenow="400"/);
    const shut = draw({ epicColCollapsed: true });
    assert.doesNotMatch(shut.html, /epic-list/);
    assert.match(shut.html, /class="col-splitter collapsed"/);
    assert.match(shut.html, /role="separator"/);
    assert.match(shut.html, /aria-valuenow="0"/);
    assert.match(shut.html, /tabindex="0"/i);
    assert.strictEqual(tracks(shut.html)?.split(/\s+/)[0], '1px');
  });

  test('no Hide epics / Show epics button exists: the divider is the only collapse affordance (bw-peny)', () => {
    for (const saved of [{}, { epicColCollapsed: true }]) {
      const { props, html } = draw(saved);
      assert.strictEqual(buttons(props).length, 0);
      assert.doesNotMatch(html, /Hide epics|Show epics|epic-collapse|epic-rail/);
    }
    assert.doesNotMatch(css(), /\.epic-collapse|\.epic-rail|\.epic-col-bar/);
  });

  test('expanding restores the width the column had: the width is kept apart from the collapsed flag', () => {
    const saved = { epicColWidth: 520, epicColCollapsed: true };
    assert.strictEqual(tracks(draw(saved).html)?.split(/\s+/)[0], '1px');
    const back = draw({ ...saved, epicColCollapsed: false });
    assert.strictEqual(tracks(back.html), '520px 1px minmax(0, 1fr)');
    assert.match(back.html, /class="epic-list"/);
  });

  test('the collapsed state survives a reload: a re-render from the persisted state is still collapsed, and junk opens the column', () => {
    assert.strictEqual(restoreEpicCollapsed(true), true);
    for (const junk of [undefined, null, 'true', 1, {}, false]) {
      assert.strictEqual(restoreEpicCollapsed(junk), false, JSON.stringify(junk));
    }
    assert.doesNotMatch(draw({ epicColCollapsed: restoreEpicCollapsed(JSON.parse(JSON.stringify({ epicColCollapsed: true })).epicColCollapsed) }).html, /epic-list/);
    const tsx = fs.readFileSync(path.join(PAGE, 'index.tsx'), 'utf8');
    assert.match(tsx, /restoreEpicCollapsed\(\s*\(vscode\.getState\(\)[^)]*epicColCollapsed/, 'the initial state is read from the page state');
    assert.match(tsx, /epicColWidth: next\.width, epicColCollapsed: next\.collapsed/, 'a change is written back, width and flag together');
  });

  test('the page drives the splitter through the pure drag and key rules', () => {
    const tsx = fs.readFileSync(path.join(PAGE, 'index.tsx'), 'utf8');
    assert.match(tsx, /dragEpicColumn\(start, ev\.clientX - startX/);
    assert.match(tsx, /keyEpicColumn\(e\.key/);
  });
});

suite("crossEpicStubs: the graph wires hover and the selection into the cross-epic stub decision (bw-gkqm.4, bw-pter)", () => {
  const tsx = () => fs.readFileSync(path.join(PAGE, 'graph.tsx'), 'utf8');

  test('the Graph view draws its lines through the Dependencies view edge layer, never the retired lanes router (bw-pter)', () => {
    const src = tsx();
    assert.match(src, /<DepBeadEdges\b/);
    assert.match(src, /mod\.layoutGraphView\(/, 'laid out and routed by dependencyLayout.ts');
    assert.doesNotMatch(src, /dispatchEdges|routeEdges|edgeJumps/);
  });

  test('a cross-epic edge draws in full only while an end is hovered or it is one of the selected bead\'s own lines', () => {
    const src = tsx();
    assert.match(src, /revealed=\{\(from, to\) => hovered === from \|\| hovered === to \|\| direct\(from, to\)\}/);
    assert.match(src, /lit=\{direct\}/, 'a selection lights exactly its own lines');
    assert.match(src, /const direct = \(from: string, to: string\): boolean => selected !== undefined && \(from === selected \|\| to === selected\);/);
  });

  test('hovered comes from the card pointer handlers already wired for the key shortcuts, not a new input', () => {
    const src = tsx();
    assert.match(src, /const \[hovered, setHovered\] = useState<string \| undefined>\(undefined\);/);
    assert.match(src, /onHover=\{setHovered\}/, 'the Card is the only thing that sets hovered');
  });
});

suite('the Dependencies epics level: epic box title on one line (bw-tzap.5)', () => {
  const { EpicBoxView } = loadComponents('depGraph.tsx');
  const title = 'A very long epic title that would wrap onto a second line'.padEnd(60, '.');

  test('a 60-character title renders in a nowrap, ellipsised span with the full title in its title attribute', () => {
    assert.strictEqual(title.length, 60);
    const box = { id: 'bw-e1', x: 0, y: 0, w: 460, h: 78 };
    const data = { id: 'bw-e1', title, other: true, open: 3, done: 0, steps: 1 };
    const html = render(h(EpicBoxView, { box, data, onOpen: () => undefined })) as string;
    assert.match(html, new RegExp(`<span class="title" title="${title}">${title}</span>`), 'the full title is on the title span');
    const rule = /\.dep-box-title \.title \{([^}]*)\}/.exec(fs.readFileSync(path.join(PAGE, 'depGraph.css'), 'utf8'))?.[1] ?? '';
    assert.match(rule, /white-space:\s*nowrap/);
    assert.match(rule, /text-overflow:\s*ellipsis/);
  });
});

suite('the epic header control: one component heads every group of beads (bw-tzap.6)', () => {
  const { LaneHead } = loadComponents('graph.tsx');
  const { EpicBoxView } = loadComponents('depGraph.tsx');
  const bar = [
    { group: 'you', label: 'Need the user', icon: 'bell', count: 2 },
    { group: 'running', label: 'Running', icon: 'play', count: 1 },
  ];
  const epic = { id: 'bw-e1', rank: 3, title: 'Alpha epic', stripe: 2, stateBar: bar };
  const facts = { ident: 'bw-e1 · P1', open: 4, done: 1, deferred: 0, steps: 2 };
  const header = (html: string) => /^<div class="([^"]*)"/.exec(html);
  const contextOf = (html: string) => /data-vscode-context="([^"]*)"/.exec(html)?.[1];

  test('the Graph lane header, the Dependencies group header and the epics-level box share one root class and show the rank and title', () => {
    const lane = render(h(LaneHead, { lane: { id: 'bw-e1', epicId: 'bw-e1', title: 'Alpha epic', columns: [[], [], [], []], plan: [], doneCards: [], ...facts }, epic })) as string;
    const data = { id: 'bw-e1', title: 'Alpha epic', other: false, epic, open: 4, done: 1, steps: 2 };
    const box = { id: 'bw-e1', x: 0, y: 0, w: 460, h: 78 };
    const group = render(h(EpicBoxView, { box, data })) as string;
    const epicsBox = render(h(EpicBoxView, { box, data, onOpen: () => undefined })) as string;
    for (const html of [lane, group, epicsBox]) {
      assert.match(header(html)![1], /^dep-box\b/, `root class in ${html.slice(0, 60)}`);
      // bw-zwhb: the Graph lane's header leads with the epic id chip; the other two keep the rank.
      assert.match(html, html === lane ? /<b class="rank id-chip">bw-e1<\/b>/ : /<b class="rank">#3<\/b>/);
      assert.match(html, /<span class="title" title="Alpha epic">Alpha epic<\/span>/);
    }
    assert.doesNotMatch(lane, /lane-head/);
  });

  test('the Graph lane header carries the epic data-vscode-context; the No epic lane header carries none', () => {
    const lane = render(h(LaneHead, { lane: { id: 'bw-e1', epicId: 'bw-e1', title: 'Alpha epic', columns: [[], [], [], []], plan: [], doneCards: [], ...facts }, epic })) as string;
    assert.strictEqual(JSON.parse((contextOf(lane) ?? '').replace(/&quot;/g, '"')).id, 'bw-e1');
    const none = render(h(LaneHead, { lane: { id: 'no-epic', title: 'No epic', columns: [[], [], [], []], plan: [], doneCards: [], ident: '', open: 2, done: 0, deferred: 0, steps: 1 } })) as string;
    assert.strictEqual(contextOf(none), undefined);
    assert.match(none, /<span class="title" title="No epic">No epic<\/span>/);
  });

  test('the beads-level group header is the shared control, not the Graph lane head', () => {
    const src = fs.readFileSync(path.join(PAGE, 'depGraph.tsx'), 'utf8');
    assert.doesNotMatch(src, /<LaneHead\b/);
    assert.match(src, /<EpicBoxView\b[^>]*box=\{\{ id: box\.id, x: 0, y: GROUP_HEAD_Y, w: box\.w, h: GROUP_HEAD_H \}\}[^>]*\bstrip\b/);
  });

  test('a strip header is the top strip of the boundary: no border, background or radius of its own (bw-cdjv)', () => {
    const strip = render(h(EpicBoxView, { box: { id: 'bw-e1', x: 0, y: 0, w: 600, h: 36 }, data: { id: 'bw-e1', title: 'Alpha epic', other: false, epic, open: 4, done: 1, steps: 2 }, strip: true })) as string;
    assert.match(header(strip)![1], /^dep-box strip\b/);
    assert.match(strip, /left: ?0px; ?top: ?0px; ?width: ?600px; ?height: ?36px/);
    const rule = /\.dep-box\.strip \{([^}]*)\}/.exec(fs.readFileSync(path.join(PAGE, 'depGraph.css'), 'utf8'))?.[1] ?? '';
    assert.match(rule, /border:\s*none/);
    assert.match(rule, /border-radius:\s*0/);
    assert.match(rule, /background:\s*var\(--vscode-sideBarSectionHeader-background/); // bw-hxhc: the lane title bar, was transparent
    assert.match(rule, /box-shadow:\s*none/);
  });

  // bw-hxhc: an epic group is a tinted container with a solid hairline; dashes mean only "not a real epic / hidden".
  const depCss = () => fs.readFileSync(path.join(PAGE, 'depGraph.css'), 'utf8');
  const ruleOf = (css: string, selector: string) =>
    new RegExp(`(?:^|\\n)${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

  test('an ordinary epic group is a solid hairline box with a quiet theme fill, no dashes (bw-hxhc AC1)', () => {
    const rule = ruleOf(depCss(), '.dep-bead-group');
    assert.match(rule, /border:\s*1px solid var\(--vscode-widget-border/);
    assert.match(rule, /background:\s*var\(--vscode-sideBar-background/);
    assert.doesNotMatch(rule, /dashed|dotted/);
  });

  test('the group header strip has a stronger background than the group fill (bw-hxhc AC2)', () => {
    const rule = ruleOf(depCss(), '.dep-box.strip');
    assert.match(rule, /background:\s*var\(--vscode-sideBarSectionHeader-background/);
    assert.doesNotMatch(rule, /background:\s*transparent/);
  });

  test('Other keeps a shape difference: no fill and a dashed border (bw-hxhc AC3)', () => {
    const rule = ruleOf(depCss(), '.dep-bead-group.other');
    assert.match(rule, /border-style:\s*dashed/);
    assert.match(rule, /background:\s*none|background:\s*transparent/);
  });

  test('high-contrast themes draw the group border solid in contrastBorder (bw-hxhc AC4)', () => {
    const css = depCss();
    assert.match(css, /\.vscode-high-contrast \.dep-bead-group\s*,?[^{]*\{[^}]*border:\s*1px solid var\(--vscode-contrastBorder\)/);
  });

  test('a collapsed group still drops its frame and fill (bw-hxhc)', () => {
    const rule = ruleOf(depCss(), '.dep-bead-group.collapsed,\n.lane.collapsed');
    assert.match(rule, /border-color:\s*transparent/);
    assert.match(rule, /background:\s*none|background:\s*transparent/);
  });
});

suite('dispatchWebview, the Dispatch page: bead mentions as pills in the reason and Peek (bw-suxd.6)', () => {
  const { BeadWhy, Peek } = loadComponents();
  const why = 'Should bw-r1 land before bw-ask?';
  const issues = [
    ...syntheticIssues(),
    bead('bw-ask', { status: 'in_progress', labels: ['dispatch-needs-input'], parent: 'bw-e1', metadata: { verify: JSON.stringify({ reason: why }) } }),
    bead('bw-e3', { issueType: 'epic', title: 'Gamma', description: 'Ships when bw-g1 lands.' }),
    bead('bw-g1', { parent: 'bw-e3' }),
  ];
  const view = buildDispatchView(deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 }), 'bw-ask');
  const noop = () => undefined;
  /** Each pill's text and its parsed `data-vscode-context`, from a rendered page. */
  const pills = (html: string) =>
    [...html.matchAll(/<span class="bead-pill" tabindex="0"[^>]*?data-vscode-context="([^"]*)"[^>]*>([^<]*)<\/span>/g)].map((m) => ({ text: m[2], context: JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&')) }));
  const explicit = (id: string, beadState: string, beadEpic: boolean) => ({
    webviewSection: 'bead',
    id,
    beadState,
    beadSession: false,
    beadTerminal: false,
    beadManual: false,
    beadEpic,
    beadHeld: false,
    beadEnded: false,
    beadStalled: false,
    beadNeverStarted: false,
    preventDefaultContextMenuItems: true,
  });

  test("BeadWhy and Peek pill the other bead the reason names, with every flag explicit, and leave the bead's own id plain", () => {
    for (const html of [render(h(BeadWhy, { column: view.selected, epics: view.epics, onSelect: noop })), render(h(Peek, { column: view.selected, epics: view.epics, card: { kind: 'decision', state: 'needs-input', word: 'Waiting on the user' }, onClose: noop, onSelect: noop, onSling: noop, onOpen: noop, onAction: noop }))]) {
      assert.deepStrictEqual(pills(html), [{ text: 'bw-r1', context: explicit('bw-r1', 'ready', false) }]);
      assert.match(html, /<p class="reason">Should <span class="bead-pill"[^>]*>bw-r1<\/span> land before bw-ask\?<\/p>/);
    }
  });

  test("dispatch.css gives .bead-pill the shared pill look: a border, a rounded shape and a focus ring (never colour alone)", () => {
    const sheet = css();
    assert.match(sheet, /\.bead-pill \{[^}]*border: 1px solid var\(--vscode-textLink-foreground\);[^}]*border-radius: var\(--r-chip\);/);
    assert.match(sheet, /\.bead-pill:focus \{[^}]*outline: 1px solid var\(--vscode-focusBorder\);/);
  });
});
