import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildLifecycle } from '../../gates/lifecycleModel';
import { resolveGatePolicy } from '../../gates/policy';
import type { EffectiveGates } from '../../gates/readPolicy';
import { effectiveForScope } from '../../gates/scope';
import { projectSettingsPath } from '../../settings/projectSettings';
import { renderGatesPage } from '../../views/gatesHtml';

/** bw-qzkv: the Gates page names every layer it could not read or ignored, in one place near the top. */
suite('gates: layer notices', () => {
  let root: string;
  let home: string;
  let repo: string;
  const page = (): string => {
    const eff = effectiveForScope({ home, name: 'proj', repoRoot: repo, showRepo: () => undefined }, 'project', []);
    return renderGatesPage(buildLifecycle(undefined, eff), {});
  };
  const block = (html: string): string => {
    const from = html.indexOf('data-layer-notices');
    assert.ok(from >= 0, 'the page has a layer-notices block');
    return html.slice(from, html.indexOf('</section>', from));
  };

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-notice-'));
    home = path.join(root, 'home');
    repo = path.join(root, 'repo');
    fs.mkdirSync(home);
    fs.mkdirSync(repo);
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('invalid-settings: the global "not valid JSON" and the local "unknown mode" notices sit together above the lifecycle', () => {
    fs.writeFileSync(path.join(home, 'settings.json'), '{ "gates": { "merge": ');
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'proj')), { recursive: true });
    fs.writeFileSync(projectSettingsPath(home, 'proj'), JSON.stringify({ gates: { merge: { entries: [{ type: 'human', mode: 'sometimes' }] } } }));
    const html = page();
    const notices = block(html);
    assert.match(notices, /global settings: not valid JSON/);
    assert.match(notices, /The local value for the Merge gate is ignored: an entry is unusable: mode must be one of approval before, review after, sampled review, automatic\./);
    assert.ok(!/human-before|human-after|sampled,|entry ignored/.test(notices), `no raw mode id or repeated "ignored" in: ${notices}`);
    assert.ok(html.indexOf('data-layer-notices') < html.indexOf('class="flow"'), 'the notices come before the stages');
    assert.ok(!/class="gate-note[^"]*ignored/.test(html), 'no notice is left under a single gate');
  });

  test('merge-locked: both loosening layers are ignored in display words, next to a lock note in the same words', () => {
    const human = (mode: 'automatic' | 'sampled', sample?: number) => ({ entries: [{ type: 'human' as const, mode, ...(sample ? { sample } : {}) }] });
    const policy = resolveGatePolicy({
      global: { merge: human('automatic') },
      repo: { merge: { lock: { minimum: 'human-before' }, entries: [{ type: 'human', mode: 'human-before' }] } },
      local: { merge: human('sampled', 5) },
    });
    const html = renderGatesPage(buildLifecycle(undefined, { policy, areas: {}, beadAreas: [], warnings: [] } as unknown as EffectiveGates), {});
    const notices = block(html);
    assert.strictEqual((notices.match(/<li data-notice="ignored">/g) ?? []).length, 2);
    assert.match(notices, /The global value for the Merge gate is ignored: it is looser than the team’s lock, which is approval before\./);
    assert.match(notices, /The local value for the Merge gate is ignored: it is looser than the team’s lock, which is approval before\./);
    assert.ok(!/human-before|human-after|minimum/.test(notices), `no raw mode id in: ${notices}`);
    assert.match(html, /no layer can go below approval before\./);
    assert.ok(!/human-before|human-after/.test(html.replace(/data-[a-z-]+="[^"]*"/g, '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '')), 'no raw mode id in visible page text');
  });

  test('with every layer usable the page has no notices block', () => {
    assert.ok(!page().includes('data-layer-notices'));
  });
});
