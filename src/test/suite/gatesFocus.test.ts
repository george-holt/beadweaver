import * as assert from 'assert';
import { effectiveGates } from '../../gates/readPolicy';
import { buildLifecycle } from '../../gates/lifecycleModel';
import { effectiveForScope } from '../../gates/scope';
import { renderAreasEditor, renderGateEditor, renderGatesPage } from '../../views/gatesHtml';

/**
 * bw-dcpz: every control on the Gates page, the gate editor and the areas editor shows the themed focus ring
 * (--vscode-focusBorder), not Chromium's default. Buttons carry btn-primary / btn-secondary (html.ts); form
 * controls are covered by FORM_STYLE's :focus-visible rule. Asserted over the rendered HTML and its CSS.
 */
const source = { home: '/h', name: 'p', repoRoot: '/r', showRepo: () => JSON.stringify({ gates: { merge: { entries: [{ type: 'unit', mode: 'human-before', sample: 2, when: { labels: ['a'] } }] } } }) };
const opts = { nonce: 'n', cspSource: 'c' };

/** Every `<tag ...>` of the given tag names in `html`. */
const tags = (html: string, names: string[]): string[] => (html.match(new RegExp(`<(${names.join('|')})\\b[^>]*>`, 'g')) ?? []);

function assertThemedButtons(html: string, label: string): void {
  const buttons = tags(html, ['button']);
  assert.ok(buttons.length > 0, `${label}: has buttons`);
  for (const b of buttons) {
    assert.ok(/class="[^"]*\bbtn-(primary|secondary)\b/.test(b), `${label}: ${b} carries btn-primary or btn-secondary`);
  }
  assert.ok(/button\.btn-primary:focus-visible, button\.btn-secondary:focus-visible \{ outline: 1px solid var\(--vscode-focusBorder\)/.test(html), `${label}: button focus rule`);
}

function assertThemedFormControls(html: string, label: string): void {
  const controls = tags(html, ['input', 'select', 'textarea']);
  assert.ok(controls.length > 0, `${label}: has form controls`);
  // One rule covers input, textarea and select (incl. radio / checkbox) on :focus-visible with the theme token.
  const rule = /input:focus-visible, textarea:focus-visible, select:focus-visible[^{]*\{ outline: 1px solid var\(--vscode-focusBorder\)/;
  assert.ok(rule.test(html), `${label}: form-control focus rule`);
  assert.ok(!/outline:\s*none/.test(html), `${label}: nothing removes the outline`);
  // bw-cegk: the ring sits outside the control's own 1px border (a positive offset). A -1px offset puts it exactly on the
  // border, so focus only recolours the border and adds nothing around the control (invisible in hc).
  const m = /input:focus-visible, textarea:focus-visible, select:focus-visible[^{]*\{([^}]*)\}/.exec(html);
  const offset = /outline-offset:\s*(-?\d+)px/.exec(m?.[1] ?? '');
  assert.ok(offset && Number(offset[1]) >= 1, `${label}: form-control ring is offset outside the border (got ${offset?.[0]})`);
}

/** The "Details" disclosure on an ignored-layer notice is keyboard-focusable too; the stylesheet always carries its ring. */
function assertThemedDisclosure(html: string, label: string): void {
  assert.ok(/summary:focus-visible \{ outline: 1px solid var\(--vscode-focusBorder\); outline-offset: [1-9]/.test(html), `${label}: <summary> focus ring`);
}

suite('gates: focus ring (bw-dcpz)', () => {
  const eff = effectiveForScope(source, 'project', []);
  const gate = effectiveGates(source).policy.merge;

  test('the Gates page buttons and picker carry the themed focus ring', () => {
    const html = renderGatesPage(buildLifecycle(undefined, eff), { ...opts, editable: true, scopes: [{ value: 'project', label: 'Project', group: 'project' }] });
    assert.ok(html.includes('data-edit-gate') && html.includes('data-edit-areas'), 'both edit buttons drawn');
    assertThemedButtons(html, 'gates page');
    assertThemedFormControls(html, 'gates page');
    assertThemedDisclosure(html, 'gates page');
  });

  test('the gate editor buttons and controls carry the themed focus ring', () => {
    const html = renderGateEditor('merge', gate, opts);
    assert.ok(html.includes('data-remove') && html.includes('id="add"') && html.includes('type="submit"') && html.includes('id="cancel"'));
    assertThemedButtons(html, 'gate editor');
    assertThemedFormControls(html, 'gate editor');
  });

  test('the areas editor buttons and controls carry the themed focus ring', () => {
    const html = renderAreasEditor({ a: { paths: ['src/'] } }, opts);
    assert.ok(html.includes('type="submit"') && html.includes('id="cancel"'));
    assertThemedButtons(html, 'areas editor');
    assertThemedFormControls(html, 'areas editor');
  });
});
