import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildLifecycle } from '../../gates/lifecycleModel';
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
    assert.match(notices, /local value for the Merge gate is ignored: entry ignored: mode must be one of/);
    assert.ok(html.indexOf('data-layer-notices') < html.indexOf('class="flow"'), 'the notices come before the stages');
    assert.ok(!/class="gate-note[^"]*ignored/.test(html), 'no notice is left under a single gate');
  });

  test('with every layer usable the page has no notices block', () => {
    assert.ok(!page().includes('data-layer-notices'));
  });
});
