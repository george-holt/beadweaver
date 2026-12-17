import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ToolGapNotifier, readToolVersionGap, toolGapEscalation, ToolVersionGap, toolVersionText, toolVersionTooltip } from '../../../dispatch/toolVersion';

const COMMIT = 'abc1234def5678901234567890123456789abcd';
const VERSION = '0.1.538';

function gap(aheadCount: number, guardrailCount: number): ToolVersionGap {
  return { commit: COMMIT, version: VERSION, aheadCount, guardrailCount };
}

/** A `ToolVersionGap` as read from a tool.json written before bw-tmhq stamped a `version` -- no `version` field. */
function gapWithoutVersion(aheadCount: number, guardrailCount: number): ToolVersionGap {
  return { commit: COMMIT, aheadCount, guardrailCount };
}

function escalating(dispatchCount: number, subjects: string[], head = 'head1'): ToolVersionGap {
  return { ...gap(subjects.length, 0), dispatchCount, subjects, head };
}

suite('tool version escalation (bw-yxvt)', () => {
  test('a gap whose commits touch src/dispatch/ escalates; a docs-only gap does not', () => {
    assert.ok(toolGapEscalation(escalating(2, ['Fix verify (bw-eptd.6)', 'Docs (bw-aaaa)'])));
    assert.strictEqual(toolGapEscalation(escalating(0, ['Docs only (bw-aaaa)'])), undefined);
    assert.strictEqual(toolGapEscalation(gap(0, 0)), undefined);
    assert.strictEqual(toolGapEscalation(undefined), undefined);
  });

  test('the message names the commit count and a bead id, and offers Promote', () => {
    const e = toolGapEscalation(escalating(2, ['Fix verify (bw-eptd.6)', 'Other']))!;
    assert.match(e.message, /2 dispatcher commits/);
    assert.match(e.message, /bw-eptd\.6/);
    assert.strictEqual(e.action, 'Promote');
  });

  test('fires once per distinct gap, again when the gap changes', () => {
    const seen = new ToolGapNotifier();
    assert.ok(seen.next(escalating(1, ['A (bw-aaaa)'], 'h1')));
    assert.strictEqual(seen.next(escalating(1, ['A (bw-aaaa)'], 'h1')), undefined);
    assert.ok(seen.next(escalating(2, ['A (bw-aaaa)', 'B (bw-bbbb)'], 'h2')));
  });

  test('a development or test build never raises it: it is a build in development, not the installed tool (bw-cajp)', () => {
    const dev = new ToolGapNotifier(false);
    assert.strictEqual(dev.next(escalating(10, ['A (bw-aaaa)'], 'h1')), undefined, 'a gap the installed tool really has, silent in a dev build');
    assert.strictEqual(dev.next(escalating(11, ['A (bw-aaaa)'], 'h2')), undefined, 'and still silent when the gap changes');
    assert.ok(new ToolGapNotifier(true).next(escalating(10, ['A (bw-aaaa)'], 'h1')), 'an installed (production) build still raises it');
    assert.ok(new ToolGapNotifier().next(escalating(10, ['A (bw-aaaa)'], 'h1')), 'raising it is the default');
  });
});

suite('tool version', () => {
  test('never promoted: no status text, and a tooltip that says so', () => {
    assert.strictEqual(toolVersionText(undefined), '');
    assert.match(toolVersionTooltip(undefined), /not promoted/);
  });

  test('up to date: names the version, not the commit, no ahead count', () => {
    assert.strictEqual(toolVersionText(gap(0, 0)), 'Tool 0.1.538 up to date');
    const tooltip = toolVersionTooltip(gap(0, 0));
    assert.match(tooltip, /0\.1\.538 \(commit abc1234def5678901234567890123456789abcd\)/);
    assert.match(tooltip, /same commit as origin\/main/);
  });

  test('behind: names how many commits main is ahead, no guardrail mention', () => {
    assert.strictEqual(toolVersionText(gap(3, 0)), 'Tool 0.1.538, main 3 ahead');
    const tooltip = toolVersionTooltip(gap(3, 0));
    assert.match(tooltip, /3 commits ahead/);
    assert.doesNotMatch(tooltip, /guardrail/);
  });

  test('behind with kit/ or pack/ changes: both counts, the guardrail one called out', () => {
    assert.strictEqual(toolVersionText(gap(5, 2)), 'Tool 0.1.538, main 5 ahead (2 guardrail)');
    assert.match(toolVersionTooltip(gap(5, 2)), /2 of them touch kit\/ or pack\//);
  });

  test('singular commit reads as "1 ahead" and "1 commit ahead", not "1 commits"', () => {
    assert.strictEqual(toolVersionText(gap(1, 0)), 'Tool 0.1.538, main 1 ahead');
    assert.match(toolVersionTooltip(gap(1, 0)), /1 commit ahead/);
  });

  test('a tool.json with no recorded version (written before bw-tmhq) falls back to the short sha', () => {
    assert.strictEqual(toolVersionText(gapWithoutVersion(0, 0)), 'Tool abc1234 up to date');
    assert.match(toolVersionTooltip(gapWithoutVersion(0, 0)), /Tool is at abc1234def5678901234567890123456789abcd,/);
  });
});

suite('the tool-version gap reads the Beadweaver checkout, never the open workspace (bw-ywkp)', () => {
  function withHome(toolJson: unknown, body: (home: string, checkout: string) => Promise<void>): Promise<void> {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ywkp-home-'));
    const checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ywkp-checkout-'));
    fs.writeFileSync(path.join(home, 'tool.json'), JSON.stringify(typeof toolJson === 'function' ? toolJson(checkout) : toolJson));
    return body(home, checkout).finally(() => {
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(checkout, { recursive: true, force: true });
    });
  }
  const answer = (args: string[]): string => (args[0] === 'log' ? 'a fix (bw-abcd)' : args[0] === 'rev-parse' ? 'b'.repeat(40) : '2');

  test('AC1: a tool.json that names no checkout runs no git command anywhere and shows no gap', async () => {
    await withHome({ commit: COMMIT, version: VERSION }, async (home) => {
      const repos: string[] = [];
      const run = async (repo: string, args: string[]): Promise<string> => (repos.push(repo), answer(args));
      assert.strictEqual(await readToolVersionGap(home, run, async () => 'main'), undefined);
      assert.deepStrictEqual(repos, []);
    });
  });

  test('AC2: the gap is computed against the checkout tool.json names, with that checkout\'s own git', async () => {
    await withHome((checkout: string) => ({ commit: COMMIT, version: VERSION, sourceRepo: checkout }), async (home, checkout) => {
      const repos = new Set<string>();
      const run = async (repo: string, args: string[]): Promise<string> => (repos.add(repo), answer(args));
      const mainRepos: string[] = [];
      const gapRead = await readToolVersionGap(home, run, async (repo) => (mainRepos.push(repo), 'main'));
      assert.strictEqual(gapRead?.aheadCount, 2);
      assert.deepStrictEqual([...repos], [checkout]);
      assert.deepStrictEqual(mainRepos, [checkout]);
    });
  });

  test('AC3: a recorded checkout that is gone is silent: no git, no throw, no gap', async () => {
    await withHome({ commit: COMMIT, sourceRepo: path.join(os.tmpdir(), 'bw-ywkp-no-such-checkout') }, async (home) => {
      let calls = 0;
      const run = async (): Promise<string> => (calls++, '');
      assert.strictEqual(await readToolVersionGap(home, run, async () => 'main'), undefined);
      assert.strictEqual(calls, 0);
    });
  });
});
