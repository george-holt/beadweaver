import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../../backend/types';
import { buildLifecycle } from '../../gates/lifecycleModel';
import { effectiveForScope, scopeChoices } from '../../gates/scope';
import { projectSettingsPath } from '../../settings/projectSettings';
import type { GateMode } from '../../gates/policy';
import { entryBadge, modePhrase, renderGatesPage } from '../../views/gatesHtml';

/** bw-uvke.5: the Gates page shows the effective policy: layer per value, team locks, loosened values, and a scope picker. */
const bead = (over: Partial<Issue> = {}): Issue => ({ id: 'bw-t', title: 't', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over });

suite('gates: effective', () => {
  let root: string;
  let home: string;
  let repo: string;
  let landed: string | undefined;
  const write = (file: string, value: unknown): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };
  const source = () => ({ home, name: 'proj', repoRoot: repo, showRepo: () => landed });
  const page = (scope = 'project', beads: Issue[] = []): string => {
    const eff = effectiveForScope(source(), scope, beads);
    return renderGatesPage(buildLifecycle(undefined, eff), {});
  };
  /** The `policy` block of one gate, as HTML. */
  const policyOf = (html: string, gate: string): string => {
    const from = html.indexOf(`data-policy="${gate}"`);
    assert.ok(from >= 0, `${gate} shows its effective policy`);
    return html.slice(from, html.indexOf('</section>', from));
  };

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-eff-'));
    home = path.join(root, 'home');
    repo = path.join(root, 'repo');
    fs.mkdirSync(home);
    fs.mkdirSync(repo);
    // Three layers: global stricter launch, the team's plan and locked merge (with an extra rule for kit-hooks), a local plan that goes below the team's.
    write(path.join(home, 'settings.json'), { gates: { launch: { entries: [{ type: 'check', mode: 'human-before' }] } } });
    landed = JSON.stringify({
      areas: { 'kit-hooks': ['kit/hooks/'] },
      gates: {
        plan: { entries: [{ type: 'human', mode: 'human-before' }] },
        merge: {
          lock: { minimum: 'human-before' },
          entries: [
            { type: 'human', mode: 'human-before' },
            { type: 'ai-review', mode: 'human-before', when: { areas: ['kit-hooks'] } },
          ],
        },
      },
    });
    write(projectSettingsPath(home, 'proj'), { gates: { plan: { entries: [{ type: 'human', mode: 'human-after' }] } } });
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('with three layers each value shows the layer it came from', () => {
    const html = page();
    assert.ok(policyOf(html, 'launch').includes('data-layer="global"') && policyOf(html, 'launch').includes('from user'));
    assert.ok(policyOf(html, 'merge').includes('data-layer="repo"') && policyOf(html, 'merge').includes('from project'));
    assert.ok(policyOf(html, 'plan').includes('data-layer="local"') && policyOf(html, 'plan').includes('from local'));
    assert.ok(policyOf(html, 'afterMerge').includes('from built-in default'));
  });

  test('bw-kdec: the Launch check at approval before shows an approval badge, not Automatic', () => {
    const launch = policyOf(page(), 'launch');
    assert.ok(launch.includes('approval before'), launch);
    assert.ok(!launch.includes('Automatic'), launch);
    assert.ok(/<span class="word">Approval<\/span>/.test(launch), launch);
  });

  test('bw-kdec: the badge word and the mode text agree for every type and mode', () => {
    const expected: Record<GateMode, { word: RegExp; text: string }> = {
      'human-before': { word: /approval/i, text: 'approval before' },
      'human-after': { word: /review after/i, text: 'review after' },
      sampled: { word: /sampled review/i, text: 'sampled review' },
      automatic: { word: /^Automatic$|^AI review$|^Decision review$/, text: 'automatic' },
    };
    for (const type of ['check', 'human', 'ai-review', 'decision-review'] as const) {
      for (const mode of ['human-before', 'human-after', 'sampled', 'automatic'] as const) {
        const word = entryBadge(type, mode).word;
        assert.ok(expected[mode].word.test(word), `${type}/${mode}: badge "${word}"`);
        assert.ok(modePhrase(mode, 5).startsWith(expected[mode].text), `${type}/${mode}: text "${modePhrase(mode, 5)}"`);
        if (type === 'check') {
          assert.ok(mode === 'automatic' ? word === 'Automatic' : word !== 'Automatic', `check/${mode}: "${word}"`);
        }
      }
    }
  });

  test('bw-hagt: the chip shape follows the effective mode: no Automatic shape beside another word', () => {
    const shape = (mode: GateMode): string => {
      const b = entryBadge('check', mode);
      return `${b.cls}|${b.icon}`;
    };
    const auto = shape('automatic');
    assert.strictEqual(entryBadge('check', 'automatic').cls, 'check');
    for (const mode of ['human-before', 'human-after', 'sampled'] as const) {
      assert.notStrictEqual(shape(mode), auto, `check/${mode} keeps the Automatic shape`);
      assert.notStrictEqual(entryBadge('check', mode).cls, 'check', `check/${mode} keeps the dashed Automatic border`);
      assert.strictEqual(shape(mode), `${entryBadge('human', mode).cls}|${entryBadge('human', mode).icon}`, `check/${mode} shape differs from a person's`);
    }
    const launch = policyOf(page(), 'launch');
    assert.ok(/class="mode human"/.test(launch) && !/class="mode check"/.test(launch), launch);
  });

  /** Every Merge gate card on the page (the gate has one per stage it appears in), as HTML. */
  const mergeCard = (html: string): string => html.split('data-gate="merge"').slice(1).map((c) => c.slice(0, c.indexOf('</section>'))).join('\n');

  test('bw-ksqs: checks declared in settings only: the Merge card does not say none are declared, and names their source', () => {
    landed = JSON.stringify({
      gates: { merge: { entries: [{ type: 'human', mode: 'human-before' }, { type: 'check', check: 'unit-tests', mode: 'automatic' }] } },
    });
    const card = mergeCard(page());
    assert.ok(card.includes('unit-tests'), card);
    assert.ok(!card.includes('No automatic checks are declared'), card);
    assert.ok(card.includes('come from the project settings, not from this project’s validations table'), card);
  });

  test('bw-ksqs: with no checks from any layer the Merge card still says none are declared', () => {
    landed = undefined;
    const card = mergeCard(page());
    assert.ok(card.includes('No automatic checks are declared'), card);
    assert.ok(!card.includes('come from the'), card);
  });

  test('a team-locked value shows a lock word and icon', () => {
    const merge = policyOf(page(), 'merge');
    assert.ok(/<span class="chip lock"><span class="icon" aria-hidden="true"><svg [^>]*>.*?<\/svg><\/span><span class="word">Locked<\/span>/.test(merge), 'the entry carries the lock icon and word');
    assert.ok(merge.includes('Locked</span> by the project settings'), 'the gate says it is locked by the project settings');
    assert.ok(!policyOf(page(), 'launch').includes('class="chip lock"'), 'an unlocked gate shows no lock');
  });

  test('a loosened local value shows "loosened" naming the team value', () => {
    const plan = policyOf(page(), 'plan');
    assert.ok(/<span class="word">Loosened<\/span> from project’s approval before/.test(plan), plan);
    assert.ok(!policyOf(page(), 'launch').includes('Loosened'));
  });

  test('choosing area kit-hooks shows that area\'s rule applying; the project view lists it only under "Rules for particular areas" (bw-yswa)', () => {
    const project = policyOf(page('project'), 'merge');
    assert.ok(!project.slice(0, project.indexOf('Rules for particular areas')).includes('AI review'), 'not among the entries that apply');
    assert.ok(project.includes('Rules for particular areas') && project.includes('AI review'));
    const merge = policyOf(page('area:kit-hooks'), 'merge');
    assert.ok(merge.includes('AI review'), merge);
  });

  test('choosing a bead applies its labels and the areas its footprint falls in', () => {
    write(projectSettingsPath(home, 'proj'), {
      gates: { launch: { entries: [{ type: 'check', mode: 'automatic', when: { labels: ['trivial'] } }] } },
    });
    const b = bead({ labels: ['trivial'], description: 'Footprint: kit/hooks/x.js\n' });
    assert.ok(policyOf(page('bead:bw-t', [b]), 'launch').includes('from local'));
    assert.ok(policyOf(page('project', [b]), 'launch').includes('from user'));
    assert.ok(policyOf(page('bead:bw-t', [b]), 'merge').includes('AI review'), 'the footprint is in kit-hooks');
  });

  test('the picker lists the project, the areas and the open beads; an unknown scope falls back to the project', () => {
    const open = bead({ id: 'bw-a', title: 'open one' });
    const closed = bead({ id: 'bw-b', title: 'done', status: 'closed' });
    const choices = scopeChoices(source(), [open, closed]);
    assert.deepStrictEqual(choices.map((c) => c.value), ['project', 'area:kit-hooks', 'bead:bw-a']);
    const html = renderGatesPage(buildLifecycle(), { scopes: choices, scope: 'area:kit-hooks', nonce: 'n0nce' });
    assert.ok(/<select id="scope">/.test(html) && /<option value="area:kit-hooks" selected>/.test(html));
    assert.ok(html.includes("script-src 'nonce-n0nce'") && html.includes('<script nonce="n0nce">'));
    assert.deepStrictEqual(effectiveForScope(source(), 'area:nope', []).policy.merge.entries.map((e) => e.type), ['human']);
  });

  /** bw-yswa: the whole-project view lists each configured area-scoped entry with its area and layer, using the UI-review fixtures' own data. */
  suite('project view lists area-scoped rules (bw-yswa)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { FIXTURES } = require(path.resolve(__dirname, '../../../scripts/ui-review/fixtures/gates.js')) as { FIXTURES: Record<string, { globalSettings?: unknown; projectSettings?: unknown; teamSettings?: unknown }> };
    const load = (name: string): void => {
      fs.rmSync(path.join(home, 'settings.json'), { force: true });
      fs.rmSync(projectSettingsPath(home, 'proj'), { force: true });
      const f = FIXTURES[name];
      if (f.globalSettings !== undefined) { write(path.join(home, 'settings.json'), f.globalSettings); }
      if (f.projectSettings !== undefined) { write(projectSettingsPath(home, 'proj'), f.projectSettings); }
      landed = f.teamSettings === undefined ? undefined : JSON.stringify(f.teamSettings);
    };
    const rules = (html: string, gate: string): string => {
      const from = html.indexOf(`data-area-rules="${gate}"`);
      assert.ok(from >= 0, `${gate} lists its area rules`);
      return html.slice(from, html.indexOf('</ul>', from));
    };

    test('area-rule: the kit-hooks ai-review rule is listed with its area and the team chip', () => {
      load('area-rule');
      const merge = rules(page(), 'merge');
      assert.ok(merge.includes('AI review') && merge.includes('data-area="kit-hooks"') && merge.includes('in area kit-hooks'), merge);
      assert.ok(merge.includes('data-layer="repo"') && merge.includes('from project'), merge);
      assert.ok(policyOf(page(), 'merge').includes('User'), 'the unconditioned entry stays in the effective policy');
    });

    test('three-layers: the team kit-hooks rule is listed', () => {
      load('three-layers');
      const merge = rules(page(), 'merge');
      assert.ok(merge.includes('AI review') && merge.includes('in area kit-hooks') && merge.includes('from project'), merge);
      assert.ok(!page().includes('data-area-rules="plan"'), 'a gate with no area rule lists none');
    });

    test('long-names: all 8 area-scoped entries are listed, one per area', () => {
      load('long-names');
      const merge = rules(page(), 'merge');
      const areas = Object.keys((JSON.parse(landed!) as { areas: Record<string, unknown> }).areas);
      assert.strictEqual(areas.length, 8);
      for (const a of areas) { assert.ok(merge.includes(`data-area="${a}"`) && merge.includes(`in area ${a}`), `lists ${a}`); }
      assert.strictEqual((merge.match(/class="entry policy-entry area-rule"/g) ?? []).length, 8);
      assert.strictEqual((merge.match(/from project/g) ?? []).length, 8);
    });

    test('an area view and a bead view do not repeat the list (their rules already apply)', () => {
      load('area-rule');
      assert.ok(!page('area:kit-hooks').includes('data-area-rules'));
    });
  });

  test('values are escaped and the page has no edit control besides the picker', () => {
    const html = renderGatesPage(buildLifecycle(undefined, effectiveForScope(source(), 'project', [])), {
      scopes: [{ value: 'project', label: '<i>x</i>', group: 'project' }],
      nonce: 'n',
    });
    assert.ok(!html.includes('<i>x</i>') && html.includes('&lt;i&gt;x&lt;/i&gt;'));
    assert.ok(!/<(input|button|textarea|form)\b/i.test(html));
    assert.strictEqual((html.match(/<select\b/g) ?? []).length, 1);
  });
});
