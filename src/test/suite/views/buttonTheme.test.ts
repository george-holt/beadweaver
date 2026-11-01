import * as assert from 'assert';
import { PANEL_STYLE, TOKEN_STYLE } from '../../../views/html';

// bw-jvfv: the shared webview buttons draw the theme's button.border and show a keyboard focus ring.

/** The declaration block of the first rule whose selector list contains `selector`. */
function declarations(css: string, selector: string): string {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').some((s) => s.trim() === selector)) {
      return m[2];
    }
  }
  return '';
}

suite('shared webview buttons follow the theme (bw-jvfv)', () => {
  const BORDER = /border:\s*1px solid var\(--vscode-button-border,\s*transparent\)/;
  const FOCUS = /outline:\s*1px solid var\(--vscode-focusBorder\)/;

  test('TOKEN_STYLE btn-primary and btn-secondary draw --vscode-button-border (AC1)', () => {
    const rule = declarations(TOKEN_STYLE, 'button.btn-primary');
    assert.match(rule, BORDER);
    assert.ok(declarations(TOKEN_STYLE, 'button.btn-secondary').length > 0);
    assert.doesNotMatch(rule, /border:\s*0\b/);
  });

  test('TOKEN_STYLE buttons get a :focus-visible outline from --vscode-focusBorder (AC1)', () => {
    for (const sel of ['button.btn-primary:focus-visible', 'button.btn-secondary:focus-visible']) {
      assert.match(declarations(TOKEN_STYLE, sel), FOCUS, sel);
    }
  });

  test('PANEL_STYLE .btn draws the border and has a focus ring too (AC1)', () => {
    assert.match(declarations(PANEL_STYLE, '.btn'), BORDER);
    assert.match(declarations(PANEL_STYLE, '.btn:focus-visible'), FOCUS);
  });
});
