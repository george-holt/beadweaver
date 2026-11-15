import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildLifecycle } from '../../gates/lifecycleModel';
import { effectiveForScope } from '../../gates/scope';
import { renderGatesPage } from '../../views/gatesHtml';
import { TOKEN_STYLE } from '../../views/html';

/** bw-mhzz: "Edit areas…" and "Edit this gate…" take the shared themed button class, not the browser default. */
suite('gates: page buttons are themed', () => {
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-btn-'));
    fs.mkdirSync(path.join(root, 'home'));
    fs.mkdirSync(path.join(root, 'repo'));
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('both edit buttons carry btn-secondary, which the page stylesheet themes with --vscode-button-* and font inherit', () => {
    const eff = effectiveForScope({ home: path.join(root, 'home'), name: 'proj', repoRoot: path.join(root, 'repo'), showRepo: () => undefined }, 'project', []);
    const html = renderGatesPage(buildLifecycle(undefined, eff), { editable: true, nonce: 'n' });
    const buttons = html.match(/<button [^>]*data-edit-(?:areas|gate)[^>]*>/g) ?? [];
    assert.ok(buttons.some((b) => b.includes('data-edit-areas')), 'Edit areas… is drawn');
    assert.ok(buttons.some((b) => b.includes('data-edit-gate')), 'Edit this gate… is drawn');
    for (const b of buttons) {
      assert.match(b, /class="btn-secondary"/, b);
    }
    assert.match(TOKEN_STYLE, /button\.btn-secondary[^{]*\{[^}]*font: inherit/);
    assert.match(TOKEN_STYLE, /button\.btn-secondary \{[^}]*--vscode-button-secondaryBackground/);
    assert.match(TOKEN_STYLE, /button\.btn-secondary[^{]*\{[^}]*--vscode-button-border/);
    assert.ok(html.includes(TOKEN_STYLE.trim().slice(0, 40)) || html.includes('button.btn-secondary'), 'the page embeds the shared stylesheet');
  });
});
