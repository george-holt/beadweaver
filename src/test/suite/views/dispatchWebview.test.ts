import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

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
    for (const m of text.matchAll(/var\(\s*(--[\w-]+)/g)) {
      assert.ok(m[1].startsWith('--vscode-') || own.has(m[1]), `${m[1]} is neither a theme variable nor defined here`);
    }
  });
});

suite('the Dispatch page: layout breakpoints', () => {
  test('three columns by default, two below about 1200 px, one below about 800 px', () => {
    const text = css();
    // Tracks at the top level: `minmax(0, 1fr)` is one track, whatever is inside its parentheses.
    const columns = (re: RegExp) => re.exec(text)?.[1].replace(/\([^)]*\)/g, 'x').trim().split(/\s+/).length;
    assert.strictEqual(columns(/\.cols\s*\{[^}]*grid-template-columns:\s*([^;]+);/), 3);
    assert.strictEqual(columns(/@media\s*\(max-width:\s*1200px\)\s*\{[^{}]*\.cols\s*\{[^}]*grid-template-columns:\s*([^;]+);/), 2);
    assert.strictEqual(columns(/@media\s*\(max-width:\s*800px\)\s*\{[^{}]*\.cols\s*\{[^}]*grid-template-columns:\s*([^;]+);/), 1);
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
  edge: 'editorIndentGuide-background',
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

suite('the Dispatch page: the graph capstone box keeps its text inside its outline (bw-hshj)', () => {
  const rule = (selector: string) => {
    const m = css().match(new RegExp(String.raw`(?:^|\n)${selector.replace(/[.]/g, '\\.')}\s*\{([^}]*)\}`));
    return m?.[1] ?? '';
  };

  test('long unbroken tokens (footprint globs, ids) wrap inside the box', () => {
    assert.match(rule('.graph-head .capstone'), /overflow-wrap:\s*anywhere/);
  });

  test('the epic description is clamped to a few lines, not rendered in full', () => {
    const r = rule('.capstone-text');
    assert.match(r, /-webkit-line-clamp:\s*\d/);
    assert.match(r, /overflow:\s*hidden/);
  });

  test('graph.tsx puts the description in the clamped element; the full text stays on the title attribute', () => {
    const tsx = fs.readFileSync(path.join(PAGE, 'graph.tsx'), 'utf8');
    assert.match(tsx, /class="meta capstone-text"/);
    assert.match(tsx, /title=\{graph\.epic\.capstone\}/);
  });
});
