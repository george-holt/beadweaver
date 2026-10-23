import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { renderAskForm, renderPermissionForm, renderScopeAsk } from '../../../views/askFormHtml';
import { parseQuestions } from '../../../views/askPrompt';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import { renderDecisionPanel } from '../../../views/decisionHtml';
import { FORM_STYLE, PANEL_STYLE, TOKEN_STYLE } from '../../../views/html';
import { ListState, renderIssuesList } from '../../../views/issuesListHtml';
import { renderTextAnswer } from '../../../views/textAnswerPanel';

// bw-gswv: one themed baseline for radios, checkboxes, text inputs, textareas and selects in the shared stylesheet,
// so no webview renders a browser-default (white) control against a dark theme and no page hand-rolls its own.

interface Rule {
  selectors: string[];
  body: string;
}

/** Every rule of a CSS text, in source order, comments stripped. */
function rulesOf(css: string): Rule[] {
  const out: Rule[] = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    out.push({ selectors: m[1].split(',').map((s) => s.trim()), body: m[2] });
  }
  return out;
}

/** The declarations of the first rule whose selector list includes `selector`. */
function ruleFor(css: string, selector: string): string {
  return rulesOf(css).find((r) => r.selectors.includes(selector))?.body ?? '';
}

const styleOf = (html: string): string => /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';

/** The values every page's own input rules carried before this bead; the shared rule must carry exactly these. */
const INPUT_COLOR = /(^|[;\s])color:\s*var\(--vscode-input-foreground\)\s*;/;
const INPUT_BACKGROUND = /background:\s*var\(--vscode-input-background\)\s*;/;
const INPUT_BORDER = /border:\s*1px solid var\(--vscode-input-border, transparent\)\s*;/;
const HARD_CODED_COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|:\s*(white|black)\b/;

const FIELD_SELECTORS = ['input[type="text"]', 'input[type="search"]', 'textarea', 'select'];

suite('formBaseline (bw-gswv): the shared stylesheet themes every form control', () => {
  test('radios and checkboxes take accent-color from --vscode-focusBorder (AC1)', () => {
    for (const sel of ['input[type="radio"]', 'input[type="checkbox"]']) {
      assert.ok(/accent-color:\s*var\(--vscode-focusBorder\)/.test(ruleFor(FORM_STYLE, sel)), sel);
    }
  });

  test('unchecked radios and checkboxes follow the theme through color-scheme (AC1)', () => {
    assert.ok(/color-scheme:\s*dark/.test(ruleFor(FORM_STYLE, 'body.vscode-dark')), 'dark');
    assert.ok(/color-scheme:\s*dark/.test(ruleFor(FORM_STYLE, 'body.vscode-high-contrast')), 'high contrast');
    assert.ok(/color-scheme:\s*light/.test(ruleFor(FORM_STYLE, 'body.vscode-light')), 'light');
    assert.ok(/color-scheme:\s*light/.test(ruleFor(FORM_STYLE, 'body.vscode-high-contrast-light')), 'high contrast light');
  });

  test('text inputs, search inputs, textareas and selects take color, background and border from --vscode-input-* (AC3)', () => {
    for (const sel of FIELD_SELECTORS) {
      const rule = ruleFor(FORM_STYLE, sel);
      assert.ok(INPUT_COLOR.test(rule), `${sel} color: ${rule}`);
      assert.ok(INPUT_BACKGROUND.test(rule), `${sel} background: ${rule}`);
      assert.ok(INPUT_BORDER.test(rule), `${sel} border: ${rule}`);
    }
    for (const sel of ['input::placeholder', 'textarea::placeholder']) {
      assert.ok(/color:\s*var\(--vscode-input-placeholderForeground\)/.test(ruleFor(FORM_STYLE, sel)), sel);
    }
  });

  test('no hard-coded color: every value is a --vscode-* variable (AC4)', () => {
    for (const r of rulesOf(FORM_STYLE)) {
      assert.ok(!HARD_CODED_COLOR.test(r.body), `${r.selectors.join(', ')}: ${r.body}`);
      for (const v of r.body.matchAll(/var\((--[\w-]+)/g)) {
        assert.ok(v[1].startsWith('--vscode-'), `${v[1]} in ${r.selectors.join(', ')}`);
      }
    }
  });

  test('both shared stylesheets carry the baseline (AC1)', () => {
    assert.ok(PANEL_STYLE.includes(FORM_STYLE), 'PANEL_STYLE');
    assert.ok(TOKEN_STYLE.includes(FORM_STYLE), 'TOKEN_STYLE');
  });
});

function issue(over: Partial<Issue> = {}): Issue {
  return { id: 'bw-1', title: 'Title', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

const ask = (multiSelect: boolean): PendingAsk => ({
  beadId: 'bw-q',
  sessionId: 's',
  toolUseId: 'toolu_q',
  toolName: 'AskUserQuestion',
  input: { questions: [{ question: 'Which?', multiSelect, options: [{ label: 'a' }, { label: 'b' }] }] },
});

/** A page, and the control markup it must actually render for the check to mean anything. */
const PAGES: { name: string; html: string; renders: string[] }[] = [
  { name: 'ask form (single-select)', html: renderAskForm(ask(false), parseQuestions(ask(false).input)!, 'n'), renders: ['type="radio"', 'type="text"'] },
  { name: 'ask form (multi-select)', html: renderAskForm(ask(true), parseQuestions(ask(true).input)!, 'n'), renders: ['type="checkbox"', 'type="text"'] },
  {
    name: 'scope ask',
    html: renderScopeAsk(
      ask(false),
      { question: 'More?', header: 'Scope', multiSelect: false, options: [{ label: 'Add to this bead' }, { label: 'Defer to a new bead' }, { label: 'Drop' }] },
      issue(),
      undefined,
      'n',
    ),
    renders: ['type="radio"'],
  },
  {
    name: 'permission form',
    html: renderPermissionForm({ ...ask(false), toolName: 'Bash', input: { command: 'npm test' } }, { choices: ['Allow once', 'Allow for this session', 'Deny'], prefixes: ['npm test'] }, 'n'),
    renders: ['type="radio"', 'type="text"'],
  },
  { name: 'issues list', html: renderIssuesList({ kind: 'issues', issues: [issue({ id: 'bw-2' })] } as ListState, 'n'), renders: ['type="checkbox"', 'type="search"'] },
  { name: 'bead panel (create)', html: renderBeadPanel({ kind: 'create', mode: { kind: 'create' } }, 'n'), renders: ['type="text"', '<select', '<textarea'] },
  {
    name: 'decision screen',
    html: renderDecisionPanel({ kind: 'ready', issue: issue({ id: 'bw-t', acceptanceCriteria: '1. [review] looks right' }), demoMedia: [] }, undefined),
    renders: ['type="radio"', 'type="checkbox"', '<textarea'],
  },
  { name: 'text answer', html: renderTextAnswer({ title: 'T', label: 'L', body: 'B', hint: 'H' }, 'n'), renders: ['<textarea'] },
];

/** Does a selector target a form control (as opposed to e.g. a label or a fieldset)? */
const targetsControl = (sel: string): boolean => /(^|[\s>+~])(input|textarea|select)\b/.test(sel) || /^(input|textarea|select)\b/.test(sel);

suite('formBaseline (bw-gswv): every webview page inherits the baseline with no per-page copy', () => {
  for (const page of PAGES) {
    test(`${page.name}: includes the shared baseline (AC2, AC3)`, () => {
      for (const tag of page.renders) {
        assert.ok(page.html.includes(tag), `${page.name} renders ${tag}`);
      }
      assert.ok(styleOf(page.html).includes(FORM_STYLE), `${page.name} embeds FORM_STYLE`);
    });

    test(`${page.name}: no page rule re-declares a control's colors, accent-color or color-scheme (AC2, AC3, AC6)`, () => {
      // With the shared rule the only one that sets these, each control's colors are exactly the shared values, which
      // are the values the removed per-page copies carried (INPUT_* above), so the rendered result is unchanged.
      const own = rulesOf(styleOf(page.html).replace(FORM_STYLE, ''));
      for (const r of own) {
        if (r.selectors.some(targetsControl)) {
          assert.ok(!/(^|[;\s])(color|background|background-color|border|accent-color):/.test(r.body), `${page.name}: ${r.selectors.join(', ')} { ${r.body} }`);
        }
        assert.ok(!/color-scheme:/.test(r.body), `${page.name}: ${r.selectors.join(', ')} sets color-scheme`);
      }
    });
  }
});
