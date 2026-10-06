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
