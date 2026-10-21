import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

/** The repo root, from `out/test/suite/views/`. Mirrors dispatchWebview.test.ts's colour check (bw-1wr.2). */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PAGE = path.join(ROOT, 'webview', 'planning');
const files = (): string[] => fs.readdirSync(PAGE, { recursive: true }).map((f) => path.join(PAGE, String(f))).filter((f) => fs.statSync(f).isFile());
const css = () => fs.readFileSync(path.join(PAGE, 'planning.css'), 'utf8');

const NAMED = 'red|green|blue|yellow|orange|purple|pink|gray|grey|black|white|brown|cyan|magenta|gold|silver|navy|teal|lime|maroon|olive|aqua|fuchsia|indigo|violet|crimson|tomato|salmon|coral';

suite('the Lanes tab page (bw-1wr.4)', () => {
  const lanes = () => fs.readFileSync(path.join(PAGE, 'lanes.tsx'), 'utf8');

  test('it draws a path for each edge the host gave, and nothing else, dashed', () => {
    assert.match(lanes(), /for \(const \{ from, to \} of lanes\.edges\)/, 'the lines come from the host’s edge list only');
    assert.match(lanes(), /lines\.map\(\(l\) => \(\s*<path/, 'one path per measured line');
    assert.match(css(), /svg\.lane-edges path \{[^}]*stroke-dasharray/, 'the edges are dashed');
  });

  test('a card click asks the host to select it; it is not selected on the page alone', () => {
    assert.match(lanes(), /onClick=\{\(\) => onSelect\(card\.id\)\}/);
    assert.match(fs.readFileSync(path.join(PAGE, 'index.tsx'), 'utf8'), /<Lanes lanes=\{view\.lanes\} onSelect=\{\(id\) => vscode\.postMessage\(\{ type: 'select', id \}\)\}/);
  });
});

suite('the Planning page: colours come only from --vscode-* variables', () => {
  test('there is a page to check', () => {
    assert.ok(files().some((f) => f.endsWith('.tsx')) && files().some((f) => f.endsWith('.css')));
  });

  test('no file uses a hex, rgb, hsl, oklch, lab, lch or hwb colour, or a named colour', () => {
    for (const file of files()) {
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
