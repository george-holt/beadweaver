import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import { renderDrafts } from '../../../views/draftsHtml';
import { renderIssuesList } from '../../../views/issuesListHtml';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const issue = { id: 'bw-1', title: 'T', status: 'open', priority: 2, issueType: 'task', dependencies: [] };

/** Every scripted page the extension builds from a string, by name. */
const PAGES: Record<string, string> = {
  'bead panel': renderBeadPanel({ kind: 'bead', issue }, 'n0nce'),
  'Issues list': renderIssuesList({ kind: 'issues', issues: [] }, 'n0nce'),
  Drafts: renderDrafts([], 'n0nce'),
};

suite('Ctrl+wheel zoom on every Beadweaver page', () => {
  for (const [name, html] of Object.entries(PAGES)) {
    test(`${name}: its nonce-tagged script is valid JavaScript and installs the zoom`, () => {
      const m = /<script nonce="n0nce">([\s\S]*)<\/script>/.exec(html);
      assert.ok(m, html);
      assert.doesNotThrow(() => new vm.Script(m![1]));
      assert.ok(m![1].includes('installZoom(vscode, window, document)'));
    });
  }

  // bw-vzhd.22: since bw-aabv the shipped bundle is minified, which renames installZoom/keepZoom inside their own
  // toString() text; a page script that then calls either by its source name threw a ReferenceError before its own
  // button handlers attached, so every scripted page's buttons were dead in the built extension.
  test('ZOOM_SOURCE still installs the zoom, and keepZoom still resolves, when html.ts is minified as dist/ is built', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const esbuild = require('esbuild') as typeof import('esbuild');
    const out = esbuild.buildSync({
      entryPoints: [path.join(ROOT, 'src', 'views', 'html.ts')],
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'node',
      minify: true,
    });
    const mod = { exports: {} as { ZOOM_SOURCE?: string } };
    new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, require);
    const source = mod.exports.ZOOM_SOURCE;
    assert.ok(source && !source.includes('function installZoom('), 'the minified build renames the function, as dist/ does');
    let state: unknown = { zoom: 1.5 };
    const vscodeApi = { getState: () => state, setState: (s: unknown) => (state = s) };
    const win = { addEventListener: () => undefined };
    const doc = { documentElement: { style: {} as { zoom?: string } } };
    const page = `${source}\nreturn keepZoom(vscode, { centre: 'x' });`;
    const kept = new Function('vscode', 'window', 'document', page)(vscodeApi, win, doc) as { zoom?: number; centre?: string };
    assert.strictEqual(doc.documentElement.style.zoom, '1.5', 'installZoom ran and applied the saved zoom');
    assert.deepStrictEqual(kept, { centre: 'x', zoom: 1.5 });
  });

  test('the Dispatch page (Queue and Graph) installs the same zoom and keeps it when it saves its own state', () => {
    const src = fs.readFileSync(path.join(ROOT, 'webview', 'dispatch', 'index.tsx'), 'utf8');
    assert.ok(/installZoom\(vscode, window, document\)/.test(src));
    assert.ok(/setState\(keepZoom\(/.test(src));
  });
});

suite('the bead panel script', () => {
  const html = PAGES['bead panel'];
  const script = /<script nonce="n0nce">([\s\S]*)<\/script>/.exec(html)![1];

  test('is the only script, nonce-tagged, and the CSP allows only that nonce', () => {
    assert.strictEqual((html.match(/<script/g) || []).length, 1);
    assert.ok(html.includes(`script-src 'nonce-n0nce'`) && html.includes(`default-src 'none'`));
  });

  test('posts to the host only via vscode.postMessage, and touches no network (bw-yzwf.11)', () => {
    assert.ok(/vscode\.postMessage/.test(script), 'the form is expected to post messages to the host since bw-yzwf.11');
    assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|eval\(/.test(script), script);
  });

  test('without a nonce the page stays static and script-free', () => {
    const bare = renderBeadPanel({ kind: 'bead', issue });
    assert.ok(!/<script/.test(bare) && !/script-src/.test(bare));
  });

  test('bead data cannot reach the script or break out of it', () => {
    const evil = renderBeadPanel({ kind: 'bead', issue: { ...issue, title: '</script><script>alert(1)</script>' } }, 'n0nce');
    assert.strictEqual((evil.match(/<script/g) || []).length, 1);
  });
});
