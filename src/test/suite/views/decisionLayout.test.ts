import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import type { FilesChanged } from '../../../dispatch/filesChanged';
import type { RunRecord } from '../../../dispatch/runRecord';
import { DecisionData, decisionScript, renderDecisionPanel } from '../../../views/decisionHtml';

/**
 * The Merge screen's layout (bw-dckx, docs/design/conventions.md "Decision screen"): one decision block, then folded
 * rows in two groups, where a row unfolds by itself only when it holds bad news.
 */

const HANDOFF = ['Found: the three references were there. They now live in one place.', 'Asked: whether to fix it here. The user said yes.', 'Not covered: the manual stage was not run.'].join('\n\n');
const USAGE = JSON.stringify({ total_cost_usd: 1.84, input_tokens: 48200, output_tokens: 31600, cache_read_input_tokens: 1410000, cache_creation_input_tokens: 212000, per_model: {} });
const RUNS = [
  { command: 'npm run compile', exitCode: 0, durationMs: 26000 },
  { command: 'npm test', exitCode: 0, passing: 885, failing: 0, durationMs: 65000 },
  { command: 'node --test a.test.js', exitCode: 0, passing: 50, failing: 0, durationMs: 700 },
];
const NOTHING_OUTSIDE = { name: 'outside-changes', ok: true, detail: 'nothing changed outside the worktree' };
const verifyOf = (runs: object[] = RUNS, extra: object[] = [NOTHING_OUTSIDE]): string =>
  JSON.stringify({ passed: true, checks: [{ name: 'handoff', ok: true, detail: '' }, { name: 'rerun', ok: true, detail: '', runs }, ...extra] });
const evidence = (...met: Array<boolean | undefined>): string =>
  JSON.stringify(met.flatMap((m, i) => (m === undefined ? [] : [{ criterion: i + 1, met: m, evidence: `evidence ${i + 1}`, points: [`point ${i + 1}`] }])));
const FILES: FilesChanged = {
  kind: 'files',
  files: [{ path: 'scripts/a.js', status: 'modified', added: 21, removed: 3, binary: false, conflict: false }, { path: 'scripts/b.js', status: 'added', added: 4, removed: 1, binary: false, conflict: false }],
  total: { files: 2, added: 25, removed: 4 },
  conflicts: [],
};
const gateRun = (over: Partial<RunRecord> = {}): RunRecord => ({
  id: 'g1', check: 'verify', source: 'verify', beads: ['bw-l'], state: 'passed', startedAt: '2026-12-10T05:10:00.000Z', endedAt: '2026-12-10T05:15:00.000Z', head: 'aaaaaaaaaaaa1111', commit: 'mmmmmmmmmmmm',
  commands: [{ command: 'npm test', startedAt: '2026-12-10T05:10:00.000Z', endedAt: '2026-12-10T05:15:00.000Z', exitCode: 0, logLine: 1 }],
  log: 'C:/repo/.git/beadweaver/runs/g1.log', ...over,
});

function issue(over: Partial<Issue> = {}, metadata: Record<string, unknown> = {}): Issue {
  return {
    id: 'bw-l', title: 'Title bw-l', status: 'in_progress', priority: 2, issueType: 'task', dependencies: [],
    acceptanceCriteria: 'First thing works. Checked by: a test.\nSecond thing works. Checked by: a test.',
    metadata: { outcome: 'done', summary: 'SUMMARY-TEXT', handoff: HANDOFF, ac_evidence: evidence(true, true), verify: verifyOf(), dispatch_usage: USAGE, dispatch_started_at: '2026-12-10T01:00:00.000Z', handoff_at: '2026-12-10T04:45:00.000Z', ...metadata },
    ...over,
  };
}

const page = (data: Partial<DecisionData> = {}, i: Issue = issue()): string =>
  renderDecisionPanel({ kind: 'ready', issue: i, demoMedia: [], files: FILES, runs: [gateRun()], branchTip: 'aaaaaaaaaaaa1111', now: Date.parse('2026-12-10T06:00:00.000Z'), ...data }, undefined, 'n0nce');

/** The decision block: from its opening tag to the first group of rows. */
const card = (html: string): string => html.slice(html.indexOf('<section class="decision-card'), html.indexOf('<section class="group"'));
/** One folded row, by id: its opening tag, its summary and its body. */
const row = (html: string, id: string): { tag: string; summary: string; body: string } => {
  const at = html.indexOf(`<details class="row" id="row-${id}"`);
  assert.ok(at >= 0, `row ${id} is on the page`);
  const end = html.indexOf('<!-- /row -->', at);
  const part = html.slice(at, end);
  return { tag: part.slice(0, part.indexOf('>') + 1), summary: part.slice(0, part.indexOf('</summary>')), body: part.slice(part.indexOf('</summary>')) };
};

suite('decision layout: the decision block (bw-dckx AC1)', () => {
  test('one block at the top holds the title, the summary, the three verdict lines and the buttons, before any detail', () => {
    const html = page();
    const block = card(html);
    assert.ok(html.indexOf('<section class="decision-card') >= 0 && html.indexOf('<section class="decision-card') < html.indexOf('<section class="group"'), 'the block comes first');
    for (const s of ['bw-l', 'Title bw-l', 'Ready to merge', 'SUMMARY-TEXT', 'id="btn-merge"', 'id="btn-reject"']) {
      assert.ok(block.includes(s), `${s} is in the block`);
    }
    assert.match(block, /<a class="verdict-line" href="#row-criteria">[\s\S]*?<strong>2 of 2<\/strong> acceptance criteria met/);
    assert.match(block, /<a class="verdict-line" href="#row-checks">[\s\S]*?Build and tests passed/);
    assert.match(block, /<a class="verdict-line" href="#row-files">[\s\S]*?<strong>2 files<\/strong> changed/);
  });

  test('a verdict line unfolds the row it points to and scrolls to it, on both shapes', () => {
    for (const kind of ['ready', 'failed'] as const) {
      const script = decisionScript(kind);
      assert.match(script, /querySelectorAll\('a\.verdict-line'\)/, `${kind}: verdict lines are wired`);
      assert.match(script, /target\.open = true;[\s\S]*?scrollIntoView/, `${kind}: the row is unfolded, then shown`);
    }
  });

  test('two labelled groups follow: For review (criteria, handoff, checks), then Supporting detail (files, run details)', () => {
    const html = page();
    const order = ['<section class="decision-card', '>For review<', 'id="row-criteria"', 'id="row-handoff"', 'id="row-checks"', '>Supporting detail<', 'id="row-files"', 'id="row-run"'];
    for (let i = 1; i < order.length; i++) {
      assert.ok(html.indexOf(order[i - 1]) >= 0 && html.indexOf(order[i - 1]) < html.indexOf(order[i]), `${order[i - 1]} before ${order[i]}`);
    }
  });
});

suite('decision layout: acceptance criteria (bw-dckx AC2)', () => {
  /** One criterion: its opening tag and its always-visible summary line. */
  const crit = (html: string, n: number): { tag: string; summary: string } => {
    const at = html.indexOf(`id="crit-${n}"`);
    assert.ok(at >= 0, `criterion ${n} is on the page`);
    const start = html.lastIndexOf('<details', at);
    return { tag: html.slice(start, html.indexOf('>', at) + 1), summary: html.slice(start, html.indexOf('</summary>', at)) };
  };

  test('every criterion shows its text and status in a line that is always visible; a met one keeps its evidence folded', () => {
    const html = page();
    for (const [n, text] of [[1, 'First thing works.'], [2, 'Second thing works.']] as const) {
      const c = crit(html, n);
      assert.ok(c.summary.includes(text) && c.summary.includes(`#${n}`), `criterion ${n} text is in its summary line`);
      assert.match(c.summary, /<span class="status met">met<\/span>/);
      assert.ok(!/\sopen[\s>]/.test(c.tag), `criterion ${n} is folded`);
    }
    assert.ok(html.indexOf('point 1') > html.indexOf('</summary>', html.indexOf('id="crit-1"')), 'the evidence is under the fold');
    assert.ok(!html.includes('<details class="row" id="row-criteria"'), 'the list of criteria itself is not folded');
  });

  test('a criterion that is not met, has no evidence or is for the user to review is already unfolded', () => {
    const i = issue({ acceptanceCriteria: 'One. Checked by: t.\nTwo. Checked by: t.\nThree. Checked by: t.\n[review] Looks right? Yes if a. No if b.' }, { ac_evidence: evidence(true, false, undefined, true) });
    const html = page({}, i);
    assert.ok(!/\sopen[\s>]/.test(crit(html, 1).tag), 'met: folded');
    for (const n of [2, 3, 4]) {
      assert.ok(/\sopen[\s>]/.test(crit(html, n).tag), `criterion ${n} is unfolded`);
    }
    assert.match(crit(html, 2).summary, /not met/);
    assert.match(crit(html, 3).summary, /no evidence/);
    assert.match(card(html), /<strong>2 of 4<\/strong> acceptance criteria met/);
  });
});

suite('decision layout: folded rows and their summaries (bw-dckx AC3)', () => {
  const folded = (tag: string): boolean => !/\sopen[\s>]/.test(tag);

  test('Handoff is one folded line naming the labels of its notes, and unfolds to the notes and the customer value', () => {
    const r = row(renderDecisionPanel({ kind: 'ready', issue: issue(), demoMedia: [] }, 'VALUE-TEXT', 'n0nce'), 'handoff');
    assert.ok(folded(r.tag));
    assert.match(r.summary, /<span class="row-sum">Found · Asked · Not covered<\/span>/);
    for (const s of ['the three references were there', 'The user said yes', 'VALUE-TEXT']) {
      assert.ok(r.body.includes(s), `${s} is under the fold`);
    }
    assert.ok(!r.body.includes('SUMMARY-TEXT'), 'the summary is in the decision block, not repeated here');
  });

  test('a handoff with no labels is summarised by its first sentence; one with no text says so', () => {
    const plain = row(page({}, issue({}, { handoff: 'Everything went to plan. Nothing else to say.' })), 'handoff');
    assert.match(plain.summary, /<span class="row-sum">Everything went to plan\.<\/span>/);
    const none = row(page({}, issue({}, { handoff: '' })), 'handoff');
    assert.match(none.summary, /<span class="row-sum">The agent wrote no handoff text<\/span>/);
  });

  test('Checks is one folded line: a bar, tests passed and failed with their share, steps not run, and earlier attempts', () => {
    const earlier = gateRun({ id: 'g0', state: 'failed', startedAt: '2026-12-10T04:00:00.000Z', endedAt: '2026-12-10T04:05:00.000Z' });
    const r = row(page({ runs: [earlier, gateRun()] }), 'checks');
    assert.ok(folded(r.tag));
    assert.match(r.summary, /<span class="bar"[^>]*>.*<i class="seg pass" style="flex:935"><\/i>.*<\/span>/);
    assert.match(r.summary, /pass 100% \(935\)/);
    assert.match(r.summary, /fail 0% \(0\)/);
    assert.match(r.summary, /0 steps not run/);
    assert.match(r.summary, /1 earlier attempt(?!s)/);
    assert.ok(r.body.includes('id="run-g1"') && r.body.includes('id="run-g0"'), 'every attempt card is under the fold');
  });

  test('Checks shows failures and steps that did not run in its bar and counts', () => {
    const failing = [{ command: 'npm test', exitCode: 1, passing: 883, failing: 2 }];
    const stopped = gateRun({ state: 'failed', planned: ['npm test', 'node a.js', 'node b.js'], commands: [{ command: 'npm test', startedAt: '2026-12-10T05:10:00.000Z', endedAt: '2026-12-10T05:15:00.000Z', exitCode: 1, logLine: 1 }] });
    const r = row(page({ kind: 'failed', runs: [stopped] }, issue({}, { verify: verifyOf(failing) })), 'checks');
    assert.match(r.summary, /<i class="seg pass" style="flex:883"><\/i><i class="seg fail" style="flex:2"><\/i>/);
    assert.match(r.summary, /pass 99\.8% \(883\)/);
    assert.match(r.summary, /<span class="stat alert">[^<]*<i class="key fail"><\/i>fail 0\.2% \(2\)<\/span>/);
    assert.match(r.summary, /2 steps not run/);
  });

  test('Checks with no test counts recorded falls back to the verdict in words', () => {
    const r = row(page({}, issue({}, { verify: verifyOf([]) })), 'checks');
    assert.match(r.summary, /<span class="row-sum">Build and tests passed, [^<]*<\/span>/);
  });

  test('Files changed is one folded line with the files and lines, and unfolds to the file list', () => {
    const r = row(page(), 'files');
    assert.ok(folded(r.tag));
    assert.match(r.summary, /<strong>2 files<\/strong> changed, <span class="file-add">\+25<\/span> <span class="file-del">-4<\/span>/);
    assert.ok(r.body.includes('class="files"') && r.body.includes('a.js'));
  });

  test('Run details is one folded line with the cost, the tokens and the time, and unfolds to the statistics', () => {
    const r = row(page(), 'run');
    assert.ok(folded(r.tag));
    assert.match(r.summary, /<strong>\$1\.84<\/strong> at API rates/);
    assert.match(r.summary, /<strong>1\.7M<\/strong> tokens/);
    assert.match(r.summary, /3h 45m/);
    assert.match(r.summary, /<span class="bar"[^>]*><i class="seg k-read" style="flex:1410000"><\/i><i class="seg k-write" style="flex:212000"><\/i><i class="seg k-in" style="flex:48200"><\/i><i class="seg k-out" style="flex:31600"><\/i><\/span>/);
    for (const s of ['class="runs"', '>Costs', 'Tokens']) {
      assert.ok(r.body.includes(s), `${s} is under the fold`);
    }
  });

  test('a plan-only bead shows its share of the window in place of a dollar figure', () => {
    const r = row(page({}, issue({}, { billing_mode: 'plan' })), 'run');
    assert.ok(!r.summary.includes('$'), 'no dollar figure');
    assert.match(r.summary, /Share of the 5-hour window/);
  });
});

suite('decision layout: bad news opens itself and is named in the decision block (bw-dckx AC4)', () => {
  const isOpen = (tag: string): boolean => /\sopen[\s>]/.test(tag);
  const before = (html: string): string => /<div class="before-merging">[\s\S]*?<\/div><!-- \/before -->/.exec(card(html))?.[0] ?? '';
  const CLEAN = 'Found: it was there.\n\nAsked: nothing.';

  test('a bead with nothing to flag shows no Before merging list, and Checks stays folded', () => {
    const html = page({}, issue({}, { handoff: CLEAN }));
    assert.strictEqual(before(html), '');
    assert.ok(!isOpen(row(html, 'checks').tag));
  });

  test('a handoff note labelled Not covered is listed', () => {
    const b = before(page());
    assert.match(b, /Before merging/);
    assert.match(b, /<dt>Not covered<\/dt><dd>the manual stage was not run\.<\/dd>/);
  });

  test('an out-of-date check is listed and the Checks row is already unfolded', () => {
    const html = page({ branchTip: 'bbbbbbbbbbbb2222' }, issue({}, { handoff: CLEAN }));
    assert.match(before(html), /<dt>Out of date<\/dt><dd>The latest check ran on commit <code>aaaaaaaaa<\/code>, and the branch has moved since\.<\/dd>/);
    assert.ok(isOpen(row(html, 'checks').tag));
    assert.match(row(html, 'checks').summary, /out of date: the branch has moved since/);
  });

  test('a failed check is listed and the Checks row is already unfolded', () => {
    const failed = gateRun({ state: 'failed', commands: [{ command: 'npm test', startedAt: '2026-12-10T05:10:00.000Z', endedAt: '2026-12-10T05:15:00.000Z', exitCode: 1, logLine: 1 }] });
    const html = page({ kind: 'failed', runs: [failed] }, issue({}, { handoff: CLEAN }));
    assert.match(before(html), /<dt>Check failed<\/dt><dd>Build and tests failed/);
    assert.ok(isOpen(row(html, 'checks').tag));
  });

  test('a failed verify check with no gate run is listed with what it found, not only its name', () => {
    const verify = JSON.stringify({ passed: false, checks: [{ name: 'outside-changes', ok: true, detail: 'nothing changed outside the worktree' }, { name: 'merge', ok: false, detail: 'conflicts with main in docs/notes.md' }] });
    const html = page({}, issue({}, { handoff: CLEAN, verify }));
    assert.match(before(html), /<dt>Check failed<\/dt><dd>merge: conflicts with main in docs\/notes\.md\.<\/dd>/);
  });

  test('a target branch that moved since the checks ran is listed', () => {
    const verify = JSON.stringify({ passed: true, verifiedTree: 'tree-then', checks: [{ name: 'rerun', ok: true, detail: '', runs: [] }] });
    const html = page({ files: { ...FILES, tree: 'tree-now' } }, issue({}, { handoff: CLEAN, verify }));
    assert.match(before(html), /<dt>Target moved<\/dt><dd>The target branch has moved since the checks ran; they run again at Merge\.<\/dd>/);
  });

  test('a change outside the worktree is listed', () => {
    const outside = { name: 'outside-changes', ok: true, warning: true, detail: '2 paths', outside: { since: '2026-12-22T00:00:00.000Z', paths: ['/main/a.txt', '/b.txt'], others: [], total: 2 } };
    const html = page({}, issue({}, { handoff: CLEAN, verify: verifyOf(RUNS, [outside]) }));
    assert.match(before(html), /<dt>Outside the worktree<\/dt><dd>2 paths changed outside the worktree\.<\/dd>/);
  });

  test('criteria not met and criteria without evidence are listed by number', () => {
    const i = issue({ acceptanceCriteria: 'One. Checked by: t.\nTwo. Checked by: t.\nThree. Checked by: t.' }, { handoff: CLEAN, ac_evidence: evidence(true, false, undefined) });
    const b = before(page({}, i));
    assert.match(b, /<dt>Not met<\/dt><dd>Criterion #2\.<\/dd>/);
    assert.match(b, /<dt>No evidence<\/dt><dd>Criterion #3\.<\/dd>/);
  });

  test('the block carries its overall state, so its edge can show it without colour being the only sign', () => {
    assert.match(page({}, issue({}, { handoff: CLEAN })), /<section class="decision-card state-pass"/);
    assert.match(page(), /<section class="decision-card state-warn"/);
    const i = issue({}, { handoff: CLEAN, ac_evidence: evidence(true, false) });
    assert.match(page({}, i), /<section class="decision-card state-fail"/);
  });
});

suite('decision layout: a Stuck bead (bw-dckx AC5)', () => {
  test('the same layout, with its question and its own buttons in the decision block, and no Merge', () => {
    const decision = { ask: 'ASK-TEXT?', options: [{ label: 'Fix it', consequence: 'the session resumes' }], recommendation: { option: 'Fix it', why: 'because' } };
    const html = page({ kind: 'failed', decision: decision as DecisionData['decision'] });
    const block = card(html);
    for (const s of ['Stuck', 'ASK-TEXT?', 'id="btn-show-session"', 'id="btn-setaside"', 'class="verdict-line"']) {
      assert.ok(block.includes(s), `${s} is in the block`);
    }
    assert.ok(!html.includes('id="btn-merge"'), 'no Merge on a Stuck bead');
    for (const id of ['handoff', 'checks', 'files', 'run']) {
      row(html, id);
    }
    assert.ok(html.includes('>For review<') && html.includes('>Supporting detail<'));
    assert.match(block, /What needs attention/);
  });
});

export { card, evidence, FILES, gateRun, issue, page, row, verifyOf };
