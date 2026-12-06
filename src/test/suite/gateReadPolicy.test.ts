import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../../backend/types';
import { effectiveGates, formatGatesShow } from '../../gates/readPolicy';
import { projectSettingsPath } from '../../settings/projectSettings';

/** bw-uvke.4: the one reader of the gate policy over global, repo (landed tree), local and the bead's gate_override. */
const bead = (over: Partial<Issue> = {}): Issue => ({ id: 'bw-t', title: 't', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over });

suite('gate policy: read', () => {
  let root: string;
  let repo: string;
  let home: string;
  /** The landed `.beadweaver/settings.json` the injected reader returns; the checkout on disk is never consulted. */
  let landed: string | undefined;
  const write = (file: string, value: unknown): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };
  const land = (value: unknown): void => {
    landed = JSON.stringify(value);
  };
  const read = (b?: Issue, files?: string[]) => effectiveGates({ home, name: 'repo', repoRoot: repo, showRepo: () => landed }, b, files);

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-'));
    repo = path.join(root, 'repo');
    home = path.join(root, 'home');
    fs.mkdirSync(home);
    fs.mkdirSync(repo);
    landed = undefined;
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test("with no files and no bead it is today's behaviour, from the default", () => {
    const e = read();
    assert.strictEqual(e.policy.merge.mode, 'human-before');
    assert.deepStrictEqual(e.policy.merge.entries.map((x) => x.layer), ['default']);
  });

  test('global, repo (landed tree), local and a bead gate_override resolve to the expected modes and layers', () => {
    write(path.join(home, 'settings.json'), {
      gates: { plan: { entries: [{ type: 'human', mode: 'human-after' }] }, launch: { entries: [{ type: 'check', mode: 'human-before' }] } },
    });
    land({
      gates: { launch: { entries: [{ type: 'check', mode: 'automatic' }] }, merge: { entries: [{ type: 'human', mode: 'sampled', sample: 5 }] } },
    });
    write(projectSettingsPath(home, 'repo'), { gates: { merge: { entries: [{ type: 'human', mode: 'human-after' }] } } });
    const override = JSON.stringify({ afterMerge: { entries: [{ type: 'check', mode: 'human-before' }] } });

    const e = read(bead({ metadata: { gate_override: override } }));
    assert.deepStrictEqual([e.policy.plan.mode, e.policy.plan.entries[0].layer], ['human-after', 'global']);
    assert.deepStrictEqual([e.policy.launch.mode, e.policy.launch.entries[0].layer], ['automatic', 'repo'], 'repo over global');
    assert.deepStrictEqual([e.policy.merge.mode, e.policy.merge.entries[0].layer], ['human-after', 'local'], 'local over repo');
    assert.deepStrictEqual([e.policy.afterMerge.mode, e.policy.afterMerge.entries[0].layer], ['human-before', 'bead']);
    assert.deepStrictEqual(read().policy.afterMerge.entries.map((x) => x.layer), ['default'], 'without the bead the override is absent');
  });

  test('a repo file edited only in a working tree has no effect: only the landed text is read', () => {
    land({ gates: { merge: { entries: [{ type: 'human', mode: 'automatic' }] } } });
    write(path.join(repo, '.beadweaver', 'settings.json'), { gates: { merge: { entries: [{ type: 'human', mode: 'human-before' }] } } });
    assert.strictEqual(read().policy.merge.mode, 'automatic', "the landed value, not the working tree's");
    landed = undefined;
    assert.deepStrictEqual(read().policy.merge.entries.map((x) => x.layer), ['default'], 'nothing landed: the default, never the working-tree file');
  });

  test('a repo lock is a floor over local, and a bead gate_override that loosens without by/at is ignored', () => {
    land({ gates: { merge: { entries: [{ type: 'human', mode: 'human-before' }], lock: { minimum: 'human-before' } } } });
    write(projectSettingsPath(home, 'repo'), { gates: { merge: { entries: [{ type: 'human', mode: 'automatic' }] } } });
    const e = read(bead({ metadata: { gate_override: { merge: { entries: [{ type: 'human', mode: 'automatic' }] } } } }));
    assert.strictEqual(e.policy.merge.mode, 'human-before');
    assert.ok(e.policy.merge.ignored.some((i) => i.layer === 'local'));
    assert.ok(e.policy.merge.ignored.some((i) => i.layer === 'bead'));
  });

  test('areas come from the layers (most specific wins per name) and put the bead in the areas its files touch', () => {
    write(path.join(home, 'settings.json'), { areas: { kit: ['x/'], docs: ['docs/'] } });
    land({ areas: { kit: ['kit/', '.claude/kit/'] } });
    const files = ['kit/hooks/a.js', 'src/b.ts'];
    const e = read(bead(), files);
    assert.deepStrictEqual(e.beadAreas, ['kit']);
    assert.deepStrictEqual([e.areas.kit.layer, e.areas.docs.layer], ['repo', 'global']);
    land({
      areas: { kit: ['kit/'] },
      gates: { merge: { entries: [{ type: 'human', mode: 'automatic', when: { areas: ['kit'] } }] } },
    });
    assert.strictEqual(read(bead(), files).policy.merge.mode, 'automatic', 'an area rule applies to a bead in the area');
    assert.strictEqual(read(bead(), ['src/b.ts']).policy.merge.mode, 'human-before', 'and not to one outside it');
  });

  test('a broken layer is a warning, not a throw, and the gate still resolves', () => {
    write(path.join(home, 'settings.json'), { gates: 'nope', areas: { a: [] } });
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'repo')), { recursive: true });
    fs.writeFileSync(projectSettingsPath(home, 'repo'), '{not json');
    const e = read(bead({ metadata: { gate_override: '{bad' } }));
    assert.strictEqual(e.policy.merge.mode, 'human-before');
    assert.ok(e.warnings.length >= 4, e.warnings.join('\n'));
  });

  test('formatGatesShow prints each gate entry and area with its layer', () => {
    land({ areas: { kit: ['kit/'] }, gates: { merge: { entries: [{ type: 'human', mode: 'sampled', sample: 5 }] } } });
    const text = formatGatesShow(read());
    assert.match(text, /^gates\.merge\s+human sampled 1 in 5\s+\(project\)$/m);
    assert.match(text, /^gates\.plan\s+human human-before\s+\(default\)$/m);
    assert.match(text, /^areas\.kit\s+\["kit\/"\]\s+\(project\)$/m);
  });
});
