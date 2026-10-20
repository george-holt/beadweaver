import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { renderAskForm, renderPermissionForm, renderScopeAsk } from '../../../views/askFormHtml';
import { parseQuestions } from '../../../views/askPrompt';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import { renderDrafts } from '../../../views/draftsHtml';
import { DraftItem } from '../../../views/draftsModel';
import { ListState, renderIssuesList } from '../../../views/issuesListHtml';

// bw-ypkh.3: the Ask form, bead panel, Drafts and Issues list share one rev-4 stylesheet (tokens,
// button hierarchy, type sizes 12/13/15, weights 400/600) instead of per-panel literals.

function issue(over: Partial<Issue> = {}): Issue {
  return { id: 'bw-1', title: 'Title', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

function draft(id: string): DraftItem {
  return { id, title: `T ${id}`, type: 'task' };
}

const ask = (): PendingAsk => ({
  beadId: 'bw-q',
  sessionId: 's',
  toolUseId: 'toolu_q',
  toolName: 'AskUserQuestion',
  input: { questions: [{ question: 'Which database?', multiSelect: false, options: [{ label: 'sqlite' }, { label: 'postgres' }] }] },
});

function styleBlockOf(html: string): string {
  const m = /<style>([\s\S]*?)<\/style>/.exec(html);
  assert.ok(m, 'no <style> block found');
  return m![1];
}

/** Strips the `:root { ... }` token-definition block, which legitimately assigns literal pixel/percent values to the tokens themselves. */
function withoutTokenRoot(css: string): string {
  return css.replace(/:root\s*\{[^}]*\}/, '');
}

function buttonTags(html: string): string[] {
  return html.match(/<button\b[^>]*>/g) ?? [];
}

function classesOf(tag: string): string[] {
  const m = /class="([^"]*)"/.exec(tag);
  return m ? m[1].split(/\s+/).filter(Boolean) : [];
}

function formBodies(html: string): string[] {
  const out: string[] = [];
  const re = /<form\b[^>]*>([\s\S]*?)<\/form>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    out.push(m[1]);
  }
  return out;
}

function checkPanel(name: string, html: string): void {
  test(`${name}: links the shared stylesheet (PANEL_STYLE tokens)`, () => {
    const css = styleBlockOf(html);
    assert.ok(css.includes('--fs-meta: 12px'), `${name} is missing the shared token block`);
    assert.ok(css.includes('--fs-body: 13px'), `${name} is missing the shared token block`);
    assert.ok(css.includes('--fs-title: 15px'), `${name} is missing the shared token block`);
    assert.ok(css.includes('.btn-primary'), `${name} is missing the shared button hierarchy`);
  });

  test(`${name}: every <button> carries a token class (.btn)`, () => {
    const tags = buttonTags(html);
    for (const tag of tags) {
      assert.ok(classesOf(tag).includes('btn'), `${name} button missing .btn: ${tag}`);
    }
  });

  test(`${name}: exactly one primary button per <form>`, () => {
    for (const body of formBodies(html)) {
      const primaries = buttonTags(body).filter((t) => classesOf(t).includes('btn-primary'));
      assert.strictEqual(primaries.length, 1, `${name} form has ${primaries.length} primary buttons`);
    }
  });

  test(`${name}: no inline font-size or border-radius literal outside the token block`, () => {
    const css = withoutTokenRoot(styleBlockOf(html));
    assert.ok(!/font-size:\s*[0-9.]/.test(css), `${name} has a literal font-size`);
    assert.ok(!/border-radius:\s*[0-9.]/.test(css), `${name} has a literal border-radius`);
  });

  test(`${name}: no literal hex color`, () => {
    const css = styleBlockOf(html);
    // a colon before the `#` distinguishes a property value (`color: #fff`) from an id selector (`#bead-form-banner`).
    assert.ok(!/:\s*#[0-9a-fA-F]{3,8}\b/.test(css), `${name} has a literal hex color`);
  });
}

suite('panelStyles (bw-ypkh.3)', () => {
  checkPanel('ask form', renderAskForm(ask(), parseQuestions(ask().input)!, 'n0nce'));
  checkPanel(
    'scope ask',
    renderScopeAsk(
      { ...ask(), toolUseId: 'toolu_s' },
      { question: 'More scope?', header: 'Scope', multiSelect: false, options: [{ label: 'Add to this bead' }, { label: 'Defer to a new bead' }, { label: 'Drop' }] },
      issue(),
      'a customer value',
      'n0nce',
    ),
  );
  checkPanel(
    'permission form',
    renderPermissionForm({ ...ask(), toolUseId: 'toolu_p', toolName: 'Bash', input: { command: 'npm test' } }, { choices: ['Allow once', 'Deny'], prefixes: [] }, 'n0nce'),
  );
  checkPanel('bead panel (edit)', renderBeadPanel({ kind: 'bead', issue: issue() }, 'n0nce'));
  checkPanel('bead panel (create)', renderBeadPanel({ kind: 'create', mode: { kind: 'create' } }, 'n0nce'));
  checkPanel('drafts (with rows)', renderDrafts([draft('bw-a'), draft('bw-b')], 'n0nce'));
  checkPanel('drafts (empty)', renderDrafts([], 'n0nce'));
  checkPanel('issues list', renderIssuesList({ kind: 'issues', issues: [issue({ id: 'bw-2' })] } as ListState, 'n0nce'));
});
