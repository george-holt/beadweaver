import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { effectiveGates } from '../../gates/readPolicy';
import { buildLifecycle } from '../../gates/lifecycleModel';
import { effectiveForScope, scopeChoices } from '../../gates/scope';
import { projectSettingsPath } from '../../settings/projectSettings';
import { renderAreasEditor, renderGateEditor, renderGatesPage } from '../../views/gatesHtml';

/**
 * bw-bztz: the Gates page and editor name the parties "the user", "the agent" and "Beadweaver"
 * (docs/design/conventions.md "Naming the parties"), never I, me, my, we, you, your, human or person.
 */

/** The text a reader sees: scripts, styles, `<code>` and tags removed, entities left as text. */
function visibleText(html: string): string {
  return html
    .replace(/<(script|style|code|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ');
}

/** Option and aria text lives in attributes and inside `<option>`; `visibleText` keeps option bodies, so add aria-labels. */
const ariaLabels = (html: string): string => [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]).join(' ');

const FORBIDDEN_CI = /\b(you|your|yours|yourself|human|humans|person|people)\b/i;
const FORBIDDEN_CS = /\b(I|me|my|we|our)\b/;

function assertNamesParties(html: string, what: string): void {
  const text = `${visibleText(html)} ${ariaLabels(html)}`;
  const ci = FORBIDDEN_CI.exec(text);
  assert.ok(!ci, `${what}: "${ci?.[0]}" in …${text.slice(Math.max(0, (ci?.index ?? 0) - 40), (ci?.index ?? 0) + 40)}…`);
  const cs = FORBIDDEN_CS.exec(text);
  assert.ok(!cs, `${what}: "${cs?.[0]}" in …${text.slice(Math.max(0, (cs?.index ?? 0) - 40), (cs?.index ?? 0) + 40)}…`);
}

suite('gates: party names', () => {
  let root: string;
  let home: string;
  let repo: string;
  let landed: string | undefined;
  const source = () => ({ home, name: 'proj', repoRoot: repo, showRepo: () => landed });

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-names-'));
    home = path.join(root, 'home');
    repo = path.join(root, 'repo');
    fs.mkdirSync(home);
    fs.mkdirSync(repo);
    landed = JSON.stringify({
      areas: { 'kit-hooks': ['kit/hooks/'] },
      gates: {
        plan: { entries: [{ type: 'human', mode: 'human-before' }] },
        merge: { lock: { minimum: 'human-before' }, entries: [{ type: 'human', mode: 'human-before' }, { type: 'ai-review', mode: 'human-before', when: { areas: ['kit-hooks'] } }] },
      },
    });
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'proj')), { recursive: true });
    // Below the team's plan and merge floor, so the page shows a loosened value and an ignored layer.
    fs.writeFileSync(projectSettingsPath(home, 'proj'), JSON.stringify({ gates: { plan: { entries: [{ type: 'human', mode: 'human-after' }] }, merge: { entries: [{ type: 'human', mode: 'automatic' }] } } }));
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('the read-only Gates page, with and without an effective policy', () => {
    assertNamesParties(renderGatesPage(buildLifecycle()), 'default page');
    assertNamesParties(renderGatesPage(buildLifecycle(undefined, effectiveForScope(source(), 'project', []))), 'page with policy');
  });

  test('the editable Gates page with its scope picker', () => {
    const eff = effectiveForScope(source(), 'project', []);
    const html = renderGatesPage(buildLifecycle(undefined, eff), { scopes: scopeChoices(source(), []), scope: 'project', nonce: 'n0nce', editable: true });
    assertNamesParties(html, 'editable page');
  });

  test('the gate editor, locked and unlocked, for every gate', () => {
    const policy = effectiveGates(source()).policy;
    for (const gate of ['plan', 'launch', 'merge', 'afterMerge'] as const) {
      assertNamesParties(renderGateEditor(gate, policy[gate], { nonce: 'n', checkNames: ['unit'] }), `${gate} editor`);
    }
    landed = undefined;
    assertNamesParties(renderGateEditor('merge', effectiveGates(source()).policy.merge, { nonce: 'n' }), 'unlocked editor');
  });

  test('the editors’ save notices and the areas editor', () => {
    const policy = effectiveGates(source()).policy;
    const notice = { ok: true, text: 'Written to the user’s project settings and read back. It takes effect now.' };
    assertNamesParties(renderGateEditor('plan', policy.plan, { nonce: 'n', notice }), 'saved notice');
    assertNamesParties(renderAreasEditor(effectiveGates(source()).areas, { nonce: 'n', notice }), 'areas editor');
  });

  test('who checks reads User in the effective policy rows and in the editor’s type and mode options', () => {
    const policy = effectiveGates(source()).policy;
    const page = renderGatesPage(buildLifecycle(undefined, effectiveForScope(source(), 'project', [])));
    assert.ok(/<span class="step">User<\/span>/.test(page), 'a policy row names the user');
    const editor = renderGateEditor('plan', policy.plan, { nonce: 'n' });
    assert.ok(editor.includes('<option value="human" selected>User</option>'), 'type option');
    assert.ok(editor.includes('The user approves first (approval before)'), 'mode option');
    assert.ok(/Who checks/.test(editor));
  });
});
