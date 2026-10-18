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
