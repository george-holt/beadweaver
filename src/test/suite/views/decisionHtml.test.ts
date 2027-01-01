import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import type { CapacityCost } from '../../../dispatch/capacityCost';
import { CostTimeline,CostTimelineEntry, SessionAggregates } from '../../../dispatch/costTimeline';
import type { ChangedFile, FilesChanged } from '../../../dispatch/filesChanged';
import { DecisionData, DecisionPanelState, decisionScript, linkPaths, renderDecisionPanel } from '../../../views/decisionHtml';
import { shortTime } from '../../../views/shortTime';
import { decisionOf } from '../../../dispatch/verify';
import type { RunRecord } from '../../../dispatch/runRecord';
import { dateTime } from '../../../views/mergeChecksModel';
import { EXPLANATION } from './costExplanationFixture';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], ...over };
}

function entry(over: Partial<CostTimelineEntry> = {}): CostTimelineEntry {
  return {
    timestamp: '2026-10-20T10:00:00.000Z',
    model: 'claude-sonnet-5-5',
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    costUsd: 0,
    toolName: undefined,
    stopReason: undefined,
    isSubagent: false,
    toolResultSize: undefined,
    ...over,
  };
}

function timeline(entries: CostTimelineEntry[], aggregates: Partial<SessionAggregates> = {}): CostTimeline {
  return {
    kind: 'ok',
    entries,
    aggregates: {
      reconstructedTotalUsd: entries.reduce((s, e) => s + (e.costUsd ?? 0), 0),
      reportedTotalUsd: undefined,
      unpricedCallCount: 0,
      idleMs: undefined,
      ...aggregates,
    },
  };
}

suite('decisionHtml: what the session changed outside its worktree (bw-dhns.2)', () => {
  const verify = (check: object) => JSON.stringify({ passed: true, checks: [{ name: 'outside-changes', ok: true, ...check }] });
  const flagged = { warning: true, detail: '2 paths', outside: { since: '2026-12-22T00:00:00.000Z', paths: ['/main/a.txt', '/home/u/.claude/settings.json'], others: ['bw-y'], total: 2 } };
  const outsidePart = (metadata: Record<string, string>): string => {
    const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-out', { metadata }), demoMedia: [] }, undefined);
    return /<section class="outside[^"]*">[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
  };

  test('a flagged bead lists each path, who else was active and that no OS boundary was on', () => {
    const part = outsidePart({ verify: verify(flagged) });
    assert.match(part, /2 paths changed outside the worktree/);
    assert.ok(part.includes('/main/a.txt') && part.includes('/home/u/.claude/settings.json'));
    assert.match(part, /Active while the session ran: the user, bw-y/);
    assert.match(part, /OS boundary: none, detection only/);
  });

  test('a clean bead shows nothing about outside changes, a flagged bead shows the warning', () => {
    assert.strictEqual(outsidePart({ verify: verify({ detail: 'nothing changed outside the worktree' }), session_boundary: 'linux' }), '');
    assert.ok(outsidePart({ verify: verify(flagged) }).startsWith('<section class="outside flagged">'));
  });

  test('the boundary comes from session_boundary', () => {
    assert.match(outsidePart({ verify: verify(flagged), session_boundary: 'windows-integrity' }), /OS boundary: windows-integrity/);
    assert.match(outsidePart({ verify: verify(flagged), session_boundary: 'detection-only' }), /OS boundary: none, detection only/);
  });

  test('a bead with no comparison says it was not checked, never that it is clean', () => {
    const none = outsidePart({ verify: verify({ detail: 'not checked: no baseline was recorded for this bead' }) });
    assert.match(none, /Not checked: no baseline was recorded/);
    const failed = outsidePart({ verify: verify({ warning: true, detail: 'changes outside the worktree could not be checked: boom' }) });
    assert.match(failed, /could not be checked: boom/);
    const older = outsidePart({ verify: JSON.stringify({ checks: [{ name: 'handoff', ok: true, detail: 'done' }] }) });
    assert.match(older, /Not checked/);
    for (const part of [none, failed, older]) {
      assert.match(part, /class="problem" role="alert">Not checked/, 'it is a warning, so an empty page only means clean');
    }
  });

  test('paths past the recorded cap are counted', () => {
    const part = outsidePart({ verify: verify({ ...flagged, outside: { ...flagged.outside, total: 250 } }) });
    assert.match(part, /250 paths changed/);
    assert.match(part, /and 248 more/);
  });
});

suite('decisionHtml plan-only Bill (bw-stxq.2)', () => {
  const usage = JSON.stringify({ total_cost_usd: 3.27, input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} });
  const planIssue = (mode: string) => issue('bw-pl', { metadata: { billing_mode: mode, dispatch_usage: usage } });
  const cost: CapacityCost = {
    window: { basisCount: 4, perMillionTokens: 6, typicalShare: 1, ownUse: 0, ownUseIntervals: 0 },
    week: { basisCount: 4, perMillionTokens: 1.5, typicalShare: 1, ownUse: 0, ownUseIntervals: 0 },
  };
  // The Bill and the per-call numbers both sit in the Stats section (bw-xjhp.1): the Bill is its label-value block.
  const parts = (html: string) => ({ bill: html.slice(html.indexOf('>Costs'), html.indexOf('</div>', html.indexOf('>Costs'))), why: html.slice(html.indexOf('<h2>Run details</h2>')) });

  test('shows the shares and no dollar charge; the list-price figure is only in Why, labelled at API rates', () => {
    const html = renderDecisionPanel(
      { kind: 'ready', issue: planIssue('plan'), demoMedia: [], capacityCost: cost, costTimelines: [timeline([entry({ costUsd: 3.27 })])] },
      undefined,
    );
    const { bill, why } = parts(html);
    assert.ok(bill.includes('Share of the week') && bill.includes('about 3% (based on 4 beads)'), bill);
    assert.ok(bill.includes('Share of the 5-hour window') && bill.includes('about 12% (based on 4 beads)'), bill);
    assert.ok(!bill.includes('$3.27') && !bill.includes('bill-label">Cost<'), 'no dollar charge in the Bill');
    assert.ok(why.includes('at API rates, not what you pay') && why.includes('$3.27'), why);
  });

  test('a stored share is what the Bill shows, even when the rate is different now (bw-erbt)', () => {
    const stored = issue('bw-st', { metadata: { billing_mode: 'plan', dispatch_usage: usage, dispatch_plan_share: JSON.stringify({ week: { share: 9, basis: 7 }, window: { share: 30, basis: 7 } }) } });
    const { bill } = parts(renderDecisionPanel({ kind: 'ready', issue: stored, demoMedia: [], capacityCost: cost }, undefined));
    assert.ok(bill.includes('about 9% (based on 7 beads)') && bill.includes('about 30% (based on 7 beads)'), bill);
    assert.ok(!bill.includes('about 3%'), 'not recomputed from the current rate');
  });

  test('no rate learned or kept reads "calibrating" on both rows; a non-plan bead keeps its Cost row', () => {
    const none = parts(renderDecisionPanel({ kind: 'ready', issue: planIssue('plan'), demoMedia: [] }, undefined)).bill;
    assert.ok(none.includes('Share of the week') && none.includes('Share of the 5-hour window'), none);
    assert.strictEqual((none.match(/calibrating/g) ?? []).length, 2, none);
    assert.ok(!none.includes('not enough readings'), none);
    const other = parts(renderDecisionPanel({ kind: 'ready', issue: planIssue('api'), demoMedia: [] }, undefined)).bill;
    assert.ok(other.includes('Cost') && other.includes('$3.27') && !other.includes('Share of the'), other);
  });
});

const buttonTags =(html: string): string[] => html.match(/<button[^>]*>/g) ?? [];

suite('decisionHtml: the AI review shows at Merge (bw-tras)', () => {
  const review = JSON.stringify({
    findings: [
      { severity: 'high', summary: 'Merges without checking the lock', file: 'src/a.ts', line: 12 },
      { severity: 'low', summary: 'Name is unclear' },
    ],
    cost: 0.42,
    at: '2026-12-01T10:00:00Z',
    effort: 'medium',
    holdAt: 'high',
  });

  test('AC1: a Ready-to-merge bead with saved findings lists each finding and the review cost', () => {
    const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-r', { metadata: { ai_review: review } }), demoMedia: [] }, undefined);
    assert.ok(html.includes('AI review'), 'the section heading');
    assert.ok(html.includes('Merges without checking the lock'), 'the high finding');
    assert.ok(html.includes('src/a.ts:12'), 'its place');
    assert.ok(html.includes('Name is unclear'), 'the low finding');
    assert.ok(html.includes('$0.42'), 'the review cost');
  });

  test('AC2: a bead held by the AI review (human-before mode, waiting_reason ai-review) shows its findings on the same screen', () => {
    const held = issue('bw-h', { labels: ['dispatch-waiting'], metadata: { ai_review: review, waiting_reason: 'ai-review', merge_mode: 'human-before' } });
    const html = renderDecisionPanel({ kind: 'ready', issue: held, demoMedia: [] }, undefined);
    assert.ok(html.includes('Merges without checking the lock'));
    assert.ok(html.includes('$0.42'));
  });

  test('no review recorded: no AI review section; a review that did not run says so', () => {
    assert.ok(!renderDecisionPanel({ kind: 'ready', issue: issue('bw-n'), demoMedia: [] }, undefined).includes('AI review'));
    const err = JSON.stringify({ findings: [], cost: 0, at: '', effort: 'medium', holdAt: 'high', error: 'claude not found' });
    const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-e', { metadata: { ai_review: err } }), demoMedia: [] }, undefined);
    assert.ok(html.includes('did not run: claude not found'));
  });
});

suite('decisionHtml: media that is no longer kept (bw-vbsy.2)', () => {
  test('a criterion whose media path is missing says "media no longer kept" in its place: no image, no error', () => {
    const evidence = [{ criterion: 1, met: true, evidence: 'shown', review: 'judge it', media: ['.beads/bw-media/bw-old/shot.png', '.beads/bw-media/bw-old/run.mp4'] }];
    const html = renderDecisionPanel(
      { kind: 'ready', issue: issue('bw-old', { acceptanceCriteria: '1. [review] looks right', metadata: { ac_evidence: JSON.stringify(evidence) } }), demoMedia: [], mediaFor: () => undefined },
      undefined,
    );
    assert.strictEqual(html.match(/media no longer kept/g)?.length, 2, 'one indicator per missing file');
    assert.ok(html.includes('.beads/bw-media/bw-old/shot.png (media no longer kept)'), 'the indicator sits where the media was');
    assert.ok(!/<img /.test(html) && !/<video /.test(html), 'no broken image or video element');
    assert.ok(!/not shown: missing/.test(html), 'the old wording is gone');
  });

  test('a [review] pointer naming a missing media file gets the same indicator; the rest of the evidence still renders', () => {
    const evidence = [{ criterion: 1, met: true, evidence: 'suite green', review: 'judge .beads/bw-media/bw-old/review.png' }];
    const html = renderDecisionPanel(
      { kind: 'ready', issue: issue('bw-old', { acceptanceCriteria: '1. [review] looks right', metadata: { ac_evidence: JSON.stringify(evidence) } }), demoMedia: [], mediaFor: () => undefined },
      undefined,
    );
    assert.ok(html.includes('review.png (media no longer kept)'));
    assert.ok(html.includes('suite green'), 'the other evidence is as before');
  });
});

suite('decisionHtml (bw-ypkh.2): Merge as the primary action, state words instead of label ids', () => {
  test('Ready to merge: Merge is the one primary button, every button carries a token class, and no raw status or dispatch label leaks through', () => {
    const state: DecisionPanelState = {
      kind: 'ready',
      issue: issue('bw-m', { labels: ['dispatch-needs-merge', 'user-facing'], acceptanceCriteria: '1. it works\n2. [review] looks right' }),
      demoMedia: [],
    };
    const html = renderDecisionPanel(state, 'ships the thing');

    const buttons = buttonTags(html);
    assert.ok(buttons.length > 0, 'at least one button rendered');
    for (const tag of buttons) {
      assert.ok(/class="btn-(primary|secondary)"/.test(tag), `button carries a token class: ${tag}`);
    }
    const primaries = buttons.filter((b) => b.includes('btn-primary'));
    assert.strictEqual(primaries.length, 1, 'exactly one primary button');
    assert.ok(primaries[0].includes('id="btn-merge"'), 'the primary button is Merge');

    assert.ok(!html.includes('in_progress'), 'no raw status id');
    assert.ok(!html.includes('dispatch-needs-merge'), 'no raw dispatch label');
    assert.ok(!/dispatch-/.test(html), 'no dispatch- prefixed text anywhere');
    assert.ok(html.includes('Ready to merge'), 'the rev-4 state word is shown instead');
    assert.ok(html.includes('user-facing'), 'a non-dispatch label still shows');
  });

  test('Stuck: no primary button, every button still carries a token class, and no raw status or dispatch label leaks through', () => {
    const state: DecisionPanelState = { kind: 'failed', issue: issue('bw-f', { labels: ['dispatch-failed'] }), demoMedia: [] };
    const html = renderDecisionPanel(state, undefined);

    const buttons = buttonTags(html);
    assert.ok(buttons.length > 0, 'at least one button rendered');
    for (const tag of buttons) {
      assert.ok(/class="btn-(primary|secondary)"/.test(tag), `button carries a token class: ${tag}`);
    }
    // bw-eptd.7: Show Session is the Stuck screen's one primary action (Retry and Send back were secondary, and are gone).
    assert.deepStrictEqual(buttons.filter((b) => b.includes('btn-primary')).map((b) => /id="([^"]+)"/.exec(b)?.[1]), ['btn-show-session']);
    // bw-wbkk: its label is Show Session; bw-eptd.7's rename was reversed by user decision 2026-10-25.
    assert.ok(html.includes('<button id="btn-show-session" class="btn-primary">Show Session</button>'), 'labelled Show Session');

    assert.ok(!html.includes('in_progress'), 'no raw status id');
    assert.ok(!html.includes('dispatch-failed'), 'no raw dispatch label');
    assert.ok(!/dispatch-/.test(html), 'no dispatch- prefixed text anywhere');
    assert.ok(html.includes('Stuck'), 'the rev-4 state word is shown instead');
  });

  test('a Merge with override shows on the record: the checks, the reason, who and when (bw-eptd.4)', () => {
    const verify = JSON.stringify({ passed: false, checks: [{ name: 'rerun', ok: false, detail: '`npm test` exit 1' }] });
    const verify_override = JSON.stringify({ checks: ['rerun'], reason: 'red on <main> too', by: 'george', at: '2026-10-23T12:00:00.000Z' });
    const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-o', { metadata: { verify, verify_override } }), demoMedia: [] }, undefined);
    assert.ok(html.includes(`Overridden at Merge:</strong> rerun <span class="muted">(george, ${shortTime('2026-10-23T12:00:00.000Z')})</span>`));
    assert.ok(html.includes('red on &lt;main&gt; too'), 'the reason, escaped');
    const plain = renderDecisionPanel({ kind: 'ready', issue: issue('bw-p', { metadata: { verify } }), demoMedia: [] }, undefined);
    assert.ok(!plain.includes('Overridden at Merge'));
  });

  // bw-xyyk: Checks is its own section above Acceptance criteria (it was card #0 inside it, bw-xjhp.3).
  // bw-dckx: it is a row of its own below the criteria, in the same For review group.
  const checksOf = (html: string): string => /<h2>Checks<\/h2>[\s\S]*?<!-- \/row -->/.exec(html)?.[0] ?? '';

  test('the Checks row sits with Acceptance criteria and shows the summary and every failing check in full', () => {
    const verify = JSON.stringify({ passed: false, checks: [{ name: 'rerun', ok: false, detail: 'line one\nline two <x>' }, { name: 'build', ok: true, detail: 'fine' }] });
    for (const kind of ['ready', 'failed'] as const) {
      const html = renderDecisionPanel({ kind, issue: issue('bw-c0', { acceptanceCriteria: '1. it works', metadata: { verify } }), demoMedia: [] }, undefined);
      const card = checksOf(html);
      assert.ok(card.includes('<pre>line one\nline two &lt;x&gt;</pre>'), `${kind}: the failing detail in full`);
      assert.ok(card.includes('rerun:'), `${kind}: the failing check named`);
      assert.ok(!card.includes('#0') && !html.includes('checks-card'), `${kind}: not numbered as a criterion`);
      assert.ok(html.indexOf('<h2>Acceptance criteria</h2>') < html.indexOf('<h2>Checks</h2>') && html.indexOf('<h2>Checks</h2>') < html.indexOf('>Supporting detail<'), `${kind}: in For review, after Acceptance criteria`);
      assert.match(html, /<details class="row" id="row-checks" open>/, `${kind}: a failing check is already unfolded`);
    }
  });

  test('with no verify results the section says none were recorded, even with no criteria', () => {
    const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-c0b', { acceptanceCriteria: '' }), demoMedia: [] }, undefined);
    assert.match(html, /<h2>Checks<\/h2>[\s\S]*No verify results were recorded\./);
  });

  test('an override shows who and why in the section', () => {
    const verify = JSON.stringify({ passed: false, checks: [{ name: 'rerun', ok: false, detail: 'x' }] });
    const verify_override = JSON.stringify({ checks: ['rerun'], reason: 'red on main too', by: 'george', at: '2026-10-23T12:00:00.000Z' });
    const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-c0c', { acceptanceCriteria: '1. a', metadata: { verify, verify_override } }), demoMedia: [] }, undefined);
    const card = checksOf(html);
    assert.ok(card.includes('Overridden at Merge:</strong> rerun'), 'the overridden check');
    assert.ok(card.includes('george') && card.includes('red on main too'), 'who and why');
  });

  test('the bead\'s criteria keep their numbers: the Checks section is not one of them', () => {
    const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-c0d', { acceptanceCriteria: '1. first\n2. second' }), demoMedia: [] }, undefined);
    assert.ok(html.includes('>#1<') && html.includes('>#2<') && !html.includes('>#3<') && !html.includes('>#0<'), 'criteria numbered 1 and 2');
  });

  test('Bill renders as aligned label-value pairs, not a full-width table', () => {
    const state: DecisionPanelState = { kind: 'ready', issue: issue('bw-b'), demoMedia: [] };
    const html = renderDecisionPanel(state, undefined);
    const billStart = html.indexOf('<div class="bill">');
    assert.ok(billStart >= 0, 'bill is a label-value pair container, not a table');
    assert.ok(html.includes('bill-label') && html.includes('bill-value'), 'bill rows carry label/value roles');
  });
});

suite('decisionHtml: a bead that failed its acceptance criteria opens the decision form with the unmet criteria and evidence (bw-derz AC2)', () => {
  const metadata = {
    waiting_reason: 'criteria-unmet',
    summary: 'built the form',
    ac_evidence: JSON.stringify([
      { criterion: 1, met: true, evidence: 'form.test.ts passes' },
      { criterion: 2, met: false, evidence: 'the sidebar row is still the old one' },
    ]),
    verify: JSON.stringify({ passed: false, checks: [{ name: 'acceptance', ok: false, detail: 'criterion 2 not met: the sidebar row is still the old one' }] }),
  };
  const failed = issue('bw-u', { labels: ['dispatch-waiting'], acceptanceCriteria: 'The form opens\nThe sidebar row differs', metadata });

  test('the page leads with the criteria ask and carries the unmet criterion and the agent\'s evidence in its detail', () => {
    const decision = decisionOf(failed, metadata);
    assert.ok(decision);
    const html = renderDecisionPanel({ kind: 'failed', issue: failed, demoMedia: [], decision }, undefined, 'n0nce');
    assert.ok(html.includes('bw-u came back without meeting its acceptance criteria. How should it proceed?'), 'the ask names the kind of failure');
    const detail = /<details class="decision-detail"[^>]*>([\s\S]*?)<\/details>/.exec(html)?.[1] ?? '';
    assert.ok(detail.includes('Criterion 2: The sidebar row differs'), detail);
    assert.ok(detail.includes('Not met: the sidebar row is still the old one'), detail);
    assert.ok(!detail.includes('Criterion 1:'), 'a met criterion is not listed as unmet');
  });
});

suite('decisionHtml: the decision (bw-beyk): ask, options with consequences, recommendation, detail collapsed', () => {
  const decision = {
    ask: 'Folding gets the widest row to about 2,400px, short of <2,000px>.',
    options: [
      { label: 'Lower AC2 to 2,500px', consequence: 'Ships today; the graph reads clearly.' },
      { label: 'Tighten ELK spacing', consequence: 'Every dependency graph gets denser.' },
      { label: 'Reshape the fixture', consequence: 'Only the test number improves.' },
    ],
    recommendation: { option: 'Lower AC2 to 2,500px', why: 'It reads clearly.' },
    detail: 'Full output: C:/logs/verify.log\n\nrerun: npm test exit 1',
  };
  const html = renderDecisionPanel({ kind: 'failed', issue: issue('bw-d', { labels: ['dispatch-waiting'] }), demoMedia: [], decision }, undefined, 'n0nce');

  test('bw-beyk AC1: the ask is shown in larger type than the body', () => {
    assert.ok(html.includes('<p class="decision-ask">Folding gets the widest row to about 2,400px, short of &lt;2,000px&gt;.</p>'), 'the ask, escaped');
    const ask = ruleFor(html, '.decision-ask');
    const size = /font-size:\s*var\(--fs-([a-z]+)\)/.exec(ask)?.[1];
    assert.ok(size === 'title', `the ask uses the title size, larger than --fs-body: ${ask}`);
    assert.ok(html.indexOf('decision-ask') < html.indexOf('Customer value'), 'the ask leads, above the evidence');
  });

  test('bw-beyk AC1: one button per option, each with its consequence, and "Recommended" on the recommended one only', () => {
    const options = html.match(/<button class="btn-secondary" data-option="\d+">[\s\S]*?<\/button>/g) ?? [];
    assert.strictEqual(options.length, 3, 'one button per option');
    decision.options.forEach((o, i) => {
      assert.ok(options[i].includes(o.label) && options[i].includes(o.consequence), `option ${i} carries its label and consequence: ${options[i]}`);
    });
    assert.ok(options[0].includes('Recommended'), 'the recommended option says so');
    assert.ok(!options[1].includes('Recommended') && !options[2].includes('Recommended'), 'no other option does');
    assert.ok(html.includes('It reads clearly.'), 'the recommendation\'s why is shown');
    assert.ok(html.includes('id="btn-discuss"'), 'Discuss… is offered');
    assert.deepStrictEqual(buttonTags(html).filter((b) => b.includes('btn-primary')).length, 1, 'Talk stays the one primary button');
  });

  test('bw-xmcn AC1: option buttons have a visible edge (--vscode-button-border with a fallback), a hover and a focus ring', () => {
    const rule = ruleFor(html, '.decision-options button');
    assert.match(rule, /border:\s*1px solid var\(--vscode-button-border,\s*var\(--vscode-panel-border[^)]*\)\)/, `edge: ${rule}`);
    assert.match(ruleFor(html, '.decision-options button:hover'), /background:\s*var\(--vscode-button-secondaryHoverBackground/, 'hover');
    assert.match(ruleFor(html, '.decision-options button:focus-visible'), /outline:\s*1px solid var\(--vscode-focusBorder\)/, 'focus ring');
    assert.match(ruleFor(html, '.decision-options button::after'), /content:\s*"›"/, 'trailing chevron');
  });

  test('bw-beyk AC1: the technical detail is inside a collapsed details element', () => {
    const details = /<details class="decision-detail"([^>]*)>([\s\S]*?)<\/details>/.exec(html);
    assert.ok(details, 'a details element');
    assert.ok(!/\bopen\b/.test(details[1]), 'collapsed: no open attribute');
    assert.ok(details[2].includes('<summary>') && details[2].includes('C:/logs/verify.log') && details[2].includes('rerun: npm test exit 1'), details[2]);
    assert.ok(!html.slice(0, html.indexOf('<details class="decision-detail"')).includes('verify.log'), 'the detail appears nowhere outside it');
  });

  test('bw-beyk AC1: the page posts the option index, Discuss and the detail being opened', () => {
    assert.ok(html.includes("vscode.postMessage({ type: 'decisionPick', index: Number(b.getAttribute('data-option')) })"), 'option click');
    assert.ok(html.includes("vscode.postMessage({ type: 'decisionDiscuss' })"), 'Discuss');
    assert.ok(html.includes("vscode.postMessage({ type: 'decisionDetail' })"), 'detail opened');
  });

  test('bw-beyk: an option labelled Discuss is its own button, and Discuss… is not offered twice; no decision, no decision block', () => {
    const withDiscuss = renderDecisionPanel(
      { kind: 'failed', issue: issue('bw-d'), demoMedia: [], decision: { ...decision, options: [...decision.options, { label: 'Discuss', consequence: 'Talk it through.' }] } },
      undefined,
    );
    assert.ok(!withDiscuss.includes('id="btn-discuss"'));
    const none = renderDecisionPanel({ kind: 'failed', issue: issue('bw-d'), demoMedia: [] }, undefined);
    assert.ok(!none.includes('class="decision-ask"') && !none.includes('data-option'));
  });
});

/** The declarations of the first rule in the page's <style> whose selector list includes `selector`. */
function ruleFor(html: string, selector: string): string {
  const css = (/<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (m[1].split(',').map((s) => s.trim()).includes(selector)) {
      return m[2];
    }
  }
  return '';
}

suite('decisionHtml form controls (bw-nkns): themed, no white boxes in dark mode', () => {
  const html = renderDecisionPanel(
    { kind: 'ready', issue: issue('bw-t', { acceptanceCriteria: '1. [review] looks right' }), demoMedia: [] },
    undefined,
  );

  test('the decision screen renders the Note and Reason textareas, rating radios and the Not right button', () => {
    assert.ok(html.includes('id="dx-note"') && html.includes('id="reason"'), 'both textareas');
    assert.ok(html.includes('type="radio" name="dx-rating"'), 'rating radios');
    assert.ok(html.includes('id="vd-badb-1"'), 'Not right');
  });

  test('textareas take background, color and border from --vscode-input-* (AC1, AC3)', () => {
    const rule = ruleFor(html, 'textarea');
    assert.ok(/background:\s*var\(--vscode-input-background\)/.test(rule), `background: ${rule}`);
    assert.ok(/(^|[;\s])color:\s*var\(--vscode-input-foreground\)/.test(rule), `color: ${rule}`);
    assert.ok(/border:[^;]*var\(--vscode-input-border/.test(rule), `border: ${rule}`);
    assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(rule), `no hard-coded color: ${rule}`);
  });

  test('textarea placeholders use --vscode-input-placeholderForeground (AC1, AC3)', () => {
    const rule = ruleFor(html, 'textarea::placeholder');
    assert.ok(/color:\s*var\(--vscode-input-placeholderForeground\)/.test(rule), `placeholder: ${rule}`);
  });

  test('radios and checkbox take accent-color from --vscode-focusBorder (AC2, AC3)', () => {
    for (const sel of ['input[type="radio"]', 'input[type="checkbox"]']) {
      const rule = ruleFor(html, sel);
      assert.ok(/accent-color:\s*var\(--vscode-focusBorder\)/.test(rule), `${sel}: ${rule}`);
    }
  });

  test('unchecked radios and checkbox follow the theme: color-scheme dark under a dark or high-contrast body, light under a light one (AC2)', () => {
    assert.ok(/color-scheme:\s*dark/.test(ruleFor(html, 'body.vscode-dark')), 'dark theme');
    assert.ok(/color-scheme:\s*dark/.test(ruleFor(html, 'body.vscode-high-contrast')), 'high contrast');
    assert.ok(/color-scheme:\s*light/.test(ruleFor(html, 'body.vscode-light')), 'light theme');
    assert.ok(/color-scheme:\s*light/.test(ruleFor(html, 'body.vscode-high-contrast-light')), 'high contrast light');
  });
});

suite('merge screen rating row (bw-kzdz): short label, smaller text, scores wrap as one group', () => {
  const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-t'), demoMedia: [] }, undefined);
  const row = /<p id="dx-rating-row">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '';

  test("the row reads 'Engineering experience rating:' without the old bracketed note", () => {
    assert.ok(row.startsWith('Engineering experience rating: <'), row);
    assert.ok(!html.includes('never blocks Merge'), 'old note gone');
  });

  test('the row is set in a size relative to the body text, not in fixed pixels', () => {
    const size = /font-size:\s*([^;]+)/.exec(ruleFor(html, '#dx-rating-row'))?.[1].trim() ?? '';
    const relative = /^(0?\.\d+)em$/.exec(size);
    assert.ok(relative, `relative size: ${size}`);
  });

  test('one no-wrap element holds all five scores, each radio with its number', () => {
    const group = /<span class="dx-scores">([\s\S]*)<\/span>$/.exec(row)?.[1] ?? '';
    for (const n of [1, 2, 3, 4, 5]) {
      assert.ok(group.includes(`<label><input type="radio" name="dx-rating" value="${n}"> ${n}</label>`), `score ${n}: ${row}`);
    }
    assert.ok(/white-space:\s*nowrap/.test(ruleFor(html, '.dx-scores')), 'group does not wrap');
  });
});

suite('decisionHtml file links (bw-tqme): evidence paths open the file', () => {
  const EXISTING = new Set(['docs/demos/bw-l/shot.png', 'src/test/suite/views/decisionHtml.test.ts']);
  const exists = (rel: string) => EXISTING.has(rel);

  test('linkPaths: an existing path, with and without :line, becomes a link; the rest of the text stays escaped', () => {
    const html = linkPaths('<b>see</b> docs/demos/bw-l/shot.png and src/test/suite/views/decisionHtml.test.ts:42.', exists);
    assert.ok(html.startsWith('&lt;b&gt;see&lt;/b&gt; '), `surrounding text is escaped: ${html}`);
    assert.ok(html.includes('<a href="#" class="file-link" data-path="docs/demos/bw-l/shot.png">docs/demos/bw-l/shot.png</a>'), html);
    assert.ok(
      html.includes('<a href="#" class="file-link" data-path="src/test/suite/views/decisionHtml.test.ts" data-line="42">src/test/suite/views/decisionHtml.test.ts:42</a>.'),
      `path:line links with its line, trailing punctuation stays outside: ${html}`,
    );
    assert.ok(!html.includes('<b>'), 'no agent-written HTML is rendered');
  });

  test('linkPaths: a missing path, a ../ escape and absolute paths render as plain text', () => {
    const everything = () => true;
    for (const text of ['src/nope.ts', '../outside/secret.txt', 'docs/../../outside.txt', '/etc/passwd', 'C:/Users/x/file.ts', 'C:\\Users\\x\\file.ts']) {
      const pred = text === 'src/nope.ts' ? exists : everything;
      const html = linkPaths(text, pred);
      assert.ok(!html.includes('<a '), `${text} is not linked: ${html}`);
    }
  });

  test('renderDecisionPanel: Evidence and [review] notes link existing files only, and the page posts openFile on click', () => {
    const state: DecisionPanelState = {
      kind: 'ready',
      issue: issue('bw-l', {
        labels: ['dispatch-needs-merge'],
        acceptanceCriteria: '1. tested\n2. [review] looks right',
        metadata: {
          ac_evidence: JSON.stringify([
            { criterion: 1, met: true, evidence: 'src/test/suite/views/decisionHtml.test.ts:10 and src/gone.ts' },
            { criterion: 2, met: true, evidence: 'screenshot', review: 'open docs/demos/bw-l/shot.png' },
          ]),
        },
      }),
      demoMedia: [],
      fileExists: exists,
    };
    const html = renderDecisionPanel(state, undefined, 'n0nce');
    assert.ok(html.includes('data-path="src/test/suite/views/decisionHtml.test.ts" data-line="10"'), 'evidence path linked');
    assert.ok(html.includes('data-path="docs/demos/bw-l/shot.png"'), 'review-note path linked');
    assert.ok(!html.includes('data-path="src/gone.ts"'), 'missing path not linked');
    assert.ok(/postMessage\(\{ type: 'openFile'/.test(html), 'the page posts openFile');

    const plain = renderDecisionPanel({ ...state, fileExists: undefined }, undefined, 'n0nce');
    assert.ok(!plain.includes('class="file-link"'), 'without an existence check nothing is linked');
  });
});

suite('decisionHtml why section (bw-uzkw.2)', () => {
  test('why section: cumulative cost, model split, top tools, idle time and sessions, each only when readable (AC1)', () => {
    const t = timeline(
      [
        entry({ model: 'claude-opus-5-5', costUsd: 0.01, thinkingTokens: 10, toolName: 'Read', toolResultSize: 42 }),
        entry({ model: 'claude-sonnet-5-5', costUsd: 0.002, toolName: 'Bash', toolResultSize: 7 }),
      ],
      { idleMs: 90_000 },
    );
    const state: DecisionPanelState = { kind: 'ready', issue: issue('bw-w'), demoMedia: [], costTimelines: [t] };
    const html = renderDecisionPanel(state, undefined);
    assert.ok(html.includes('claude-opus-5-5') && html.includes('claude-sonnet-5-5'), 'model split names each model');
    assert.ok(html.includes('Read') && html.includes('42'), 'top tool call by context added');
    assert.ok(html.includes('Sessions: 1'), 'sessions for the bead');
    assert.ok(/Idle time: 1m/.test(html), 'idle time shown when the session reported one');
  });

  test('why section: no cost-state row labels the total "reconstructed from calls" (AC2)', () => {
    const t = timeline([entry({ costUsd: 0.01 })]); // no reportedTotalUsd
    const state: DecisionPanelState = { kind: 'ready', issue: issue('bw-w2'), demoMedia: [], costTimelines: [t] };
    const html = renderDecisionPanel(state, undefined);
    assert.ok(html.includes('reconstructed from calls'), 'a bead with no cost-state row is flagged reconstructed');
  });

  test('why section: reported and reconstructed totals differing by more than 5% are both shown (AC2)', () => {
    const t = timeline([entry({ costUsd: 0.95 })], { reportedTotalUsd: 1.1 }); // ~13.6% apart
    const state: DecisionPanelState = { kind: 'ready', issue: issue('bw-w3'), demoMedia: [], costTimelines: [t] };
    const html = renderDecisionPanel(state, undefined);
    assert.ok(html.includes('Reported $1.10 vs. reconstructed $0.95'), 'both totals shown on a >5% gap');
  });

  test('why section: every dollar figure carries the list-price-estimate label and names the window as the binding constraint on Pro/Max (AC3)', () => {
    const t = timeline([entry({ costUsd: 0.01 })], { reportedTotalUsd: 0.01 });
    const state: DecisionPanelState = { kind: 'ready', issue: issue('bw-w4'), demoMedia: [], costTimelines: [t] };
    const html = renderDecisionPanel(state, undefined);
    assert.ok(html.includes('Dollar figures here are list-price estimates'), 'the list-price-estimate label is present');
    assert.ok(html.includes('5-hour/7-day window') && html.includes('binding constraint'), 'the window is named as the binding constraint on Pro/Max');
  });

  test('why section: an unreadable transcript version shows the message and no numbers; the Bill section is unchanged (AC4)', () => {
    const state: DecisionPanelState = {
      kind: 'ready',
      issue: issue('bw-w5', { metadata: { dispatch_usage: JSON.stringify({ total_cost_usd: 0.5, input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} }) } }),
      demoMedia: [],
      costTimelines: [{ kind: 'unreadable', version: '9.9.9-future' }],
    };
    const html = renderDecisionPanel(state, undefined);
    assert.ok(html.includes('cannot read this transcript version 9.9.9-future'));
    const numbersStart = html.indexOf('cannot read this transcript version');
    assert.ok(!html.slice(numbersStart).includes('Cumulative cost'), 'no numbers after the unreadable message');
    assert.ok(html.includes('$0.50'), 'the Bill section, reading dispatch_usage, is unaffected');
  });
});

suite('decisionHtml why section: explain cost (bw-uzkw.4)', () => {
  const whyBodyOf = (html: string): string => {
    const start = html.indexOf('<h2>Why</h2>');
    const next = html.indexOf('<h2>', start + 1);
    return html.slice(start, next === -1 ? html.length : next);
  };
  const numbers = timeline([entry({ costUsd: 0.01 })], { reportedTotalUsd: 0.01 });

  test('explain cost AC1: the decision screen leads its Why section with the explanation, opinion label, cause links and investigation cost', () => {
    const state: DecisionPanelState = {
      kind: 'ready',
      issue: issue('bw-e', { metadata: { cost_explanation: JSON.stringify(EXPLANATION) } }),
      demoMedia: [],
      costTimelines: [numbers],
      explanation: { investigation: timeline([entry({ costUsd: 0.02 })], { reportedTotalUsd: 0.02 }) },
    };
    const why = whyBodyOf(renderDecisionPanel(state, undefined));
    assert.ok(why.includes('&lt;cache&gt;') && /<span class="badge"[^>]*>opinion<\/span>/.test(why));
    assert.ok(!why.includes('Cumulative cost'), 'the numbers moved to Stats (bw-xjhp.1)');
    assert.strictEqual((why.match(/class="explain-cause"/g) ?? []).length, 2);
    assert.ok(why.includes('Investigation cost: $0.02 (list-price estimate)'));
  });

  test('cost explanation: without one, both decision states show no Why section and a small Explain the cost on the Costs heading, wired by the page script', () => {
    for (const kind of ['ready', 'failed'] as const) {
      const html = renderDecisionPanel({ kind, issue: issue('bw-e2'), demoMedia: [] }, undefined, 'n0nce');
      assert.ok(!html.includes('<h2>Why</h2>') && !html.includes('No explanation yet'), `${kind}: no Why section`);
      assert.ok(/<h3>Costs <button[^>]*id="btn-explain-cost"[^>]*>Explain the cost<\/button><\/h3>/.test(html), `${kind}: a control on the Costs heading`);
      assert.strictEqual((html.match(/id="btn-explain-cost"/g) ?? []).length, 1, `${kind}: not a second button`);
      assert.ok(html.includes("type: 'explainCost'") && html.includes("type: 'openCause'"), kind);
    }
  });

  test('cost explanation: pressing it (asked) shows the Why section; a stored explanation shows it and drops the control', () => {
    const asked = renderDecisionPanel({ kind: 'ready', issue: issue('bw-e4'), demoMedia: [], explanation: { asked: true } }, undefined);
    assert.ok(whyBodyOf(asked).includes('No explanation yet'), 'asked: the Why section appears');
    const stored = renderDecisionPanel({ kind: 'ready', issue: issue('bw-e5', { metadata: { cost_explanation: JSON.stringify(EXPLANATION) } }), demoMedia: [] }, undefined);
    assert.ok(whyBodyOf(stored).includes('opinion'), 'stored: shown without asking');
    assert.ok(!stored.includes('id="btn-explain-cost"'), 'stored: no control');
  });

  test('Costs heading: the decision page names the section Costs, not Bill', () => {
    const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-e6'), demoMedia: [] }, undefined);
    assert.ok(html.includes('<h3>Costs') && !html.includes('>Bill<') && !html.includes('<h3>Bill'));
  });

  test('explain cost AC3: a malformed or refused explanation keeps the numbers and shows one "No explanation" line', () => {
    const numbersOf = (html: string) => html.slice(html.indexOf('<p>Dollar figures'));
    const plainNumbers = numbersOf(renderDecisionPanel({ kind: 'ready', issue: issue('bw-e3'), demoMedia: [], costTimelines: [numbers] }, undefined));
    for (const [over, refusal] of [
      [{ metadata: { cost_explanation: '[]' } }, undefined],
      [{}, 'bw-e3 has a live session: Explain the cost would start a second process on its transcript. Use View output to watch it'],
    ] as Array<[Partial<Issue>, string | undefined]>) {
      const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-e3', over), demoMedia: [], costTimelines: [numbers], explanation: { refusal, asked: true } }, undefined);
      assert.strictEqual((whyBodyOf(html).match(/No explanation/g) ?? []).length, 1);
      assert.strictEqual(numbersOf(html), plainNumbers);
    }
  });
});

suite('decision screen empty sections and shared stylesheet (bw-expb)', () => {
  const bare = (over: Partial<Issue> = {}): DecisionPanelState => ({ kind: 'ready', issue: issue('bw-e', { labels: ['dispatch-needs-merge'], acceptanceCriteria: '1. it works', ...over }), demoMedia: [] });

  test('decision screen: a bead with no demo shows no Demo line at all (bw-dckx: an empty state is not news)', () => {
    const html = renderDecisionPanel(bare(), undefined);
    assert.ok(!html.includes('<h2>Demo</h2>') && !html.includes('Demo:'), 'nothing about a demo');
    assert.ok(html.indexOf('<h2>Acceptance criteria</h2>') < html.indexOf('it works'));
  });

  test('decision screen: demo media that was removed by age is still said, in one muted line', () => {
    const html = renderDecisionPanel({ ...bare(), mediaPruned: true } as DecisionPanelState, undefined);
    assert.match(html, /<p class="muted empty-section">Demo: media no longer kept[^<]+<\/p>/);
  });

  test('decision screen: a filled section renders its heading and content', () => {
    const html = renderDecisionPanel(bare(), 'ships the thing');
    assert.ok(html.includes('<h3>Customer value</h3><p>ships the thing</p>'));
    assert.ok(!html.includes('Customer value: '), 'no empty line for a filled section');
  });

  test('decision screen: headings come from the shared stylesheet at 13px, not a local 12px rule', () => {
    const html = renderDecisionPanel(bare(), undefined);
    const css = /<style[^>]*>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
    assert.strictEqual((css.match(/\bh2\s*\{/g) ?? []).length, 1, 'one h2 rule');
    assert.match(css, /h2\s*\{\s*font-size:\s*var\(--fs-body\)/);
  });
});

suite('decision page order (bw-xjhp.1)', () => {
  const runs = [{ command: 'npm test', exitCode: 0, passing: 5, failing: 0, durationMs: 1200 }];
  const verify = JSON.stringify({ checks: [{ name: 'tests', ok: true, detail: 'ok', runs }] });
  const usage = JSON.stringify({ total_cost_usd: 1, input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} });
  const full = (kind: 'ready' | 'failed'): string =>
    renderDecisionPanel(
      {
        kind,
        issue: issue('bw-o', {
          acceptanceCriteria: '1. [after-merge] later 2. works',
          metadata: {
            outcome: 'done',
            summary: 'SUMMARY-TEXT',
            handoff: 'HANDOFF-TEXT',
            verify,
            dispatch_usage: usage,
          },
        }),
        demoMedia: [],
        costTimelines: [timeline([entry({ costUsd: 1, toolName: 'Read', toolResultSize: 100 })])],
      },
      'VALUE-TEXT',
    );

  for (const kind of ['ready', 'failed'] as const) {
    test(`decision page order: ${kind} reads the summary and Decide in the decision block, then criteria, after merge, handoff (text, value), checks, files, then Run details (bw-dckx)`, () => {
      const html = full(kind);
      const at = (s: string): number => html.indexOf(s);
      const order = ['SUMMARY-TEXT', '<h2>Decide</h2>', '<h2>Acceptance criteria</h2>', 'After merge', '<h2>Handoff</h2>', 'HANDOFF-TEXT', 'VALUE-TEXT', '<h2>Checks</h2>', '<h2>Files changed</h2>', '<h2>Run details</h2>'];
      for (let i = 1; i < order.length; i++) {
        assert.ok(at(order[i - 1]) >= 0 && at(order[i - 1]) < at(order[i]), `${order[i - 1]} before ${order[i]}`);
      }
    });

    test(`decision page order: ${kind} Run details holds the command runs, bill, model split, top tools and turns per tool, and nothing above it does`, () => {
      const html = full(kind);
      const stats = html.slice(html.indexOf('<h2>Run details</h2>'));
      for (const s of ['class="runs"', '>Costs', 'Cumulative cost', 'Model and thinking split', 'Top tool calls by context added', 'Turns per tool']) {
        assert.ok(stats.includes(s), `${s} in Run details`);
        assert.ok(!html.slice(0, html.indexOf('<h2>Run details</h2>')).includes(s), `${s} not above Run details`);
      }
    });
  }
});

suite('decision screen shows the handoff summary and text (bw-ydyz)', () => {
  const exists = (rel: string) => rel === 'src/views/decisionHtml.ts';
  const handoffMeta = (summary?: string, handoff?: string) => ({
    outcome: 'done',
    ...(summary !== undefined ? { summary } : {}),
    ...(handoff !== undefined ? { handoff } : {}),
  });

  for (const kind of ['ready', 'failed'] as const) {
    test(`${kind}: the summary is in the decision block above the acceptance criteria, and the handoff text is in its own row (bw-dckx)`, () => {
      const html = renderDecisionPanel(
        { kind, issue: issue('bw-h', { acceptanceCriteria: '1. works', metadata: handoffMeta('Built the thing.', 'Cross-checked 283 files.') }), demoMedia: [] },
        undefined,
      );
      const at = html.indexOf('Built the thing.');
      assert.ok(at >= 0 && at < html.indexOf('<h2>Acceptance criteria</h2>'), 'the summary is above the criteria');
      assert.ok(html.indexOf('<h2>Handoff</h2>') >= 0 && html.indexOf('<h2>Handoff</h2>') < html.indexOf('Cross-checked 283 files.'), 'the handoff text is under the Handoff row');
    });
  }

  test('HTML in the text is escaped and a repo path is linked as in evidence', () => {
    const html = renderDecisionPanel(
      { kind: 'ready', issue: issue('bw-h', { metadata: handoffMeta('<img src=x onerror=1> see src/views/decisionHtml.ts:5', '<script>x</script>') }), demoMedia: [], fileExists: exists },
      undefined,
    );
    assert.ok(!html.includes('<img src=x') && !html.includes('<script>x'), 'not rendered');
    assert.ok(html.includes('&lt;img src=x onerror=1&gt;') && html.includes('&lt;script&gt;x&lt;/script&gt;'));
    assert.ok(html.includes('data-path="src/views/decisionHtml.ts" data-line="5"'), 'path linked');
  });

  test('no handoff text, no section', () => {
    for (const meta of [undefined, handoffMeta()]) {
      const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-h', { metadata: meta }), demoMedia: [] }, undefined);
      assert.ok(!html.includes('<h3>Summary</h3>') && !html.includes('<h3>Handoff</h3>'), 'no summary or handoff text');
    }
  });
});

suite('quiet path links (bw-xjhp.5)', () => {
  const FILES = new Set(['src/thing.ts', 'docs/demos/bw-q/shot.png']);
  const FOLDERS = new Set(['docs/demos/bw-q']);
  const exists = (rel: string) => FILES.has(rel);
  const folderExists = (rel: string) => FOLDERS.has(rel);

  test('a path in agent text is a link with no buttons after it', () => {
    const html = linkPaths('see src/thing.ts:3 now', exists, { folderExists });
    assert.ok(html.includes('<a href="#" class="file-link" data-path="src/thing.ts" data-line="3">src/thing.ts:3</a> now'), html);
    assert.ok(!html.includes('path-act') && !html.includes('Reveal in File Explorer') && !html.includes('Copy full path'), html);
  });

  test('a folder named in the text is a link that reveals it, with no buttons', () => {
    const html = linkPaths('all in docs/demos/bw-q.', exists, { folderExists });
    assert.ok(html.includes('<a href="#" class="folder-link" data-path="docs/demos/bw-q">docs/demos/bw-q</a>.'), html);
    assert.ok(!html.includes('path-act'), html);
    const page = renderDecisionPanel({ kind: 'ready', issue: issue('bw-q', {}), demoMedia: [], fileExists: exists }, undefined, 'n0nce');
    assert.ok(/closest\('\.folder-link'\)[\s\S]*type: 'revealPath'/.test(page), 'the page posts revealPath for a folder link');
  });

  test('demo media lines keep Reveal in File Explorer and Copy full path; evidence text around them does not', () => {
    const html = renderDecisionPanel(
      {
        kind: 'ready',
        issue: issue('bw-q', {
          acceptanceCriteria: '1. shown',
          metadata: { ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'see src/thing.ts', media: ['docs/demos/bw-q/shot.png'] }]) },
        }),
        demoMedia: [],
        fileExists: exists,
        folderExists,
        // The media is on this machine (a file that is gone shows "media no longer kept" instead, bw-vbsy.2).
        mediaFor: (rel) => ({ rel, kind: 'image', uri: `vscode-resource:/${rel}` }),
      },
      undefined,
      'n0nce',
    );
    assert.ok(html.includes('data-act="reveal" data-path="docs/demos/bw-q/shot.png"'), 'media keeps Reveal');
    assert.ok(html.includes('data-act="copy" data-path="docs/demos/bw-q/shot.png"'), 'media keeps Copy full path');
    assert.ok(!html.includes('data-act="reveal" data-path="src/thing.ts"'), 'a path in the evidence text gets no buttons');
  });
});

suite('handoff paragraphs (bw-xjhp.5)', () => {
  const exists = (rel: string) => rel === 'src/thing.ts';
  const meta = (summary: string, handoff: string) => ({ outcome: 'done', summary, handoff });

  test('summary and handoff are paragraphs, one per line, with a leading label set apart', () => {
    const html = renderDecisionPanel(
      { kind: 'ready', issue: issue('bw-p', { metadata: meta('What was built: the <b>thing</b>\n\nResult: passes in src/thing.ts', 'No label here\nKnown: none') }), demoMedia: [], fileExists: exists },
      undefined,
    );
    assert.ok(html.includes('<p class="note"><strong class="note-label">What was built:</strong> the &lt;b&gt;thing&lt;/b&gt;</p>'), 'label, escaped text');
    assert.ok(html.includes('<strong class="note-label">Result:</strong> passes in <a href="#" class="file-link" data-path="src/thing.ts">src/thing.ts</a></p>'), 'label and quiet link');
    assert.ok(html.includes('<p class="note">No label here</p>'), 'a line with no label is a plain paragraph');
    assert.ok(html.includes('<strong class="note-label">Known:</strong> none'), 'second line is its own paragraph');
    assert.strictEqual((html.match(/<p class="note">/g) ?? []).length, 4, 'a blank line makes no paragraph');
    assert.ok(!/<h3>(Summary|Handoff)<\/h3><pre>/.test(html), 'no preformatted block');
  });
});

suite('decision screen criterion layout (bw-cwtp.6)', () => {
  const render = (criteria: string): string =>
    renderDecisionPanel({ kind: 'ready', issue: issue('bw-c', { acceptanceCriteria: criteria }), demoMedia: [] }, undefined);

  test('AC1: the claim is the prominent text and the Checked by part is smaller beneath it', () => {
    const html = render('1. A user sees the claim first. Checked by: a decisionHtml unit test.');
    assert.ok(html.includes('<span class="ac-text">A user sees the claim first.</span>'), 'claim alone in ac-text');
    assert.ok(html.includes('<p class="ac-checked muted"><small>Checked by: a decisionHtml unit test.</small></p>'), 'check smaller beneath');
    assert.ok(html.indexOf('ac-text">A user') < html.indexOf('ac-checked muted'), 'claim before check');
  });

  test('AC2: a [review] criterion shows its question, Yes if and No if, with the two buttons below', () => {
    const html = render('1. [review] Does the layout read well? Yes if the claim leads. No if the check leads.');
    assert.ok(html.includes('<span class="ac-text">Does the layout read well?</span>'), 'question');
    assert.ok(html.includes('<strong>Yes if</strong> the claim leads.'), 'yes if');
    assert.ok(html.includes('<strong>No if</strong> the check leads.'), 'no if');
    const judge = /<div class="ac-judge">[\s\S]*?<!-- \/ac-card -->/.exec(html)?.[0] ?? '';
    assert.ok(judge.includes('Yes if') && judge.includes('No if'), 'yes and no in the judge row');
    assert.ok(html.indexOf('id="vd-okb-1"') > html.indexOf('class="ac-judge"'), 'the buttons follow the question');
  });

  test('AC3: a criterion with no Checked by renders as one text, as before', () => {
    const html = render('1. it works\n2. [review] looks right');
    assert.ok(html.includes('<span class="ac-text">it works</span>'));
    assert.ok(html.includes('<span class="ac-text">[review] looks right</span>'));
    assert.ok(!html.includes('<p class="ac-checked') && !html.includes('<div class="ac-judge"'), 'no markup for the new parts (the stylesheet names the classes)');
  });
});

suite('decision screen files changed (bw-xjhp.6)', () => {
  const ready = (files: DecisionData['files'], metadata: Record<string, unknown> = {}): string =>
    renderDecisionPanel({ kind: 'ready', issue: issue('bw-f', { metadata }), demoMedia: [], landsOn: 'release', files }, undefined);
  const file = (over: Partial<ChangedFile>): ChangedFile => ({ path: 'src/a.ts', status: 'modified', added: 3, removed: 1, binary: false, conflict: false, ...over });
  const result = (files: ChangedFile[], extra: Partial<Extract<FilesChanged, { kind: 'files' }>> = {}): FilesChanged => ({
    kind: 'files',
    files,
    total: { files: files.length, added: files.reduce((n, f) => n + (f.added ?? 0), 0), removed: files.reduce((n, f) => n + (f.removed ?? 0), 0) },
    conflicts: files.filter((f) => f.conflict).map((f) => f.path),
    ...extra,
  });

  test('files changed: a row per file with its status, folder dimmed, counts, and a total, under What the agent reported', () => {
    const html = ready(result([file({}), file({ path: 'new.ts', status: 'added', added: 5, removed: 0 }), file({ path: 'old/x.ts', status: 'deleted', added: 0, removed: 7 })]));

    assert.ok(html.indexOf('>Supporting detail<') >= 0 && html.indexOf('>Supporting detail<') < html.indexOf('<h2>Files changed</h2>'));
    assert.match(html, /file-status modified">modified<\/td><td><span class="file-dir">src\/<\/span><a href="#" class="file-link" data-path="src\/a\.ts">a\.ts<\/a><\/td><td><span class="file-add">\+3<\/span> <span class="file-del">-1<\/span>/);
    assert.match(html, /file-status added">added<\/td><td><a href="#" class="file-link" data-path="new\.ts">new\.ts<\/a>/);
    assert.match(html, /file-status deleted">deleted<\/td><td><span class="file-dir">old\/<\/span><a href="#" class="file-link" data-path="old\/x\.ts">x\.ts<\/a>/);
    assert.match(html, /3 files changed, <span class="file-add">\+8<\/span> <span class="file-del">-8<\/span>/);
  });

  test('files changed: a binary file shows binary with Reveal in File Explorer and Copy full path, a text file does not', () => {
    const html = ready(result([file({ path: 'img/logo.png', status: 'added', binary: true, added: undefined, removed: undefined }), file({})]));

    const row = /<tr class="file-row"><td class="file-status added">.*?<\/tr>/s.exec(html)?.[0] ?? '';
    assert.match(row, /binary<\/span>/);
    assert.match(row, /data-act="reveal" data-path="img\/logo\.png">Reveal in File Explorer/);
    assert.match(row, /data-act="copy" data-path="img\/logo\.png">Copy full path/);
    assert.strictEqual((html.match(/Reveal in File Explorer/g) ?? []).length, 1);
  });

  test('files changed merged: a merged bead says the list is its merge commit against its parent', () => {
    const html = ready(result([file({})], { merged: 'abcdef0123456789' }));

    assert.match(html, /The merge commit abcdef0123 against its parent/);
  });

  test('files changed: loading, none, old git and unavailable each read plainly', () => {
    assert.match(ready({ kind: 'loading' }), /Reading the files from git/);
    assert.match(ready({ kind: 'none' }), /Files changed: none: the bead has no branch and no merged commit/);
    assert.match(ready({ kind: 'old-git', version: '2.30.2' }), /needs git 2\.38 or newer, and the installed git is 2\.30\.2/);
    assert.match(ready({ kind: 'unavailable', reason: 'the branch x does not exist here' }), /Not shown: the branch x does not exist here/);
  });

  test('trial merge conflict: a line at the top names the target and what Merge does, and the conflicting files are marked', () => {
    const html = ready(result([file({ path: 'src/a.ts', conflict: true }), file({ path: 'b.ts' })]));

    assert.ok(html.indexOf('<p class="conflict-line') >= 0 && html.indexOf('<p class="conflict-line') < html.indexOf('>For review<'), 'in the decision block, before the rows');
    assert.match(html, /<details class="row" id="row-files" open>/, 'the Files changed row is already unfolded');
    assert.match(html, /conflicts with release\.<\/strong> Merge will send the conflict to the bead's session/);
    assert.match(html, /<tr class="file-row conflicted">.*?a\.ts<\/a> <span class="file-conflict">conflict<\/span>/s);
    assert.strictEqual((html.match(/<span class="file-conflict">/g) ?? []).length, 1);
    assert.ok(!ready(result([file({})])).includes('<p class="conflict-line'), 'no line without a conflict');
  });

  test('target moved: the page says the checks rerun at Merge only when verify ran on a different merged tree', () => {
    const verify = (tree: string): Record<string, unknown> => ({ verify: JSON.stringify({ checks: [], verifiedTree: tree }) });
    const trial = result([file({})], { tree: 'bbbb' });

    assert.match(ready(trial, verify('aaaa')), /The target has moved since the checks ran; they rerun at Merge/);
    assert.ok(!ready(trial, verify('bbbb')).includes('has moved'), 'same tree: the checks ran on exactly this merge');
    assert.ok(!ready(trial, {}).includes('has moved'), 'no recorded tree: nothing to compare');
    assert.ok(!ready(result([file({ conflict: true })], { tree: 'bbbb' }), verify('aaaa')).includes('has moved'), 'a conflict is its own message');
  });
});

suite('decision screen Checks: a run under a second shows tenths (bw-ntmj)', () => {
  test('a 250 ms run reads 0.3s in the Duration column, not 0s', () => {
    const checks = [{ name: 'rerun', ok: true, detail: '', runs: [{ command: 'python -m pytest -q', exitCode: 0, passing: 8, failing: 0, durationMs: 250 }] }];
    const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-d', { acceptanceCriteria: '1. works', metadata: { verify: JSON.stringify({ checks }) } }), demoMedia: [] }, undefined);
    assert.match(html, /<td><code>python -m pytest -q<\/code><\/td><td>0<\/td><td>8<\/td><td>0<\/td><td>0\.3s<\/td>/);
  });
});

/** A stub page: elements by id (and the selectors the decision script uses), enough to click and change. */
interface StubEl { id: string; hidden: boolean; value: string; listeners: Record<string, Array<() => void>>; focused: boolean; textContent: string; checked?: boolean; }
function stubPage(html: string, ids: string[], withRadios = false) {
  const { runInNewContext } = require('vm') as typeof import('vm');
  const els: Record<string, StubEl> = {};
  for (const id of ids) {
    const tag = new RegExp(`<[a-z]+ [^>]*id="${id}"[^>]*>`).exec(html)?.[0] ?? '';
    els[id] = { id, hidden: /\bhidden\b/.test(tag), value: '', listeners: {}, focused: false, textContent: '' };
  }
  const radios: StubEl[] = withRadios ? [1, 2, 3].map((n) => ({ id: '', hidden: false, value: String(n), listeners: {}, focused: false, textContent: '' })) : [];
  const wire = (el: StubEl) => Object.assign(el, { addEventListener: (t: string, f: () => void) => { (el.listeners[t] ??= []).push(f); }, focus: () => { el.focused = true; } });
  Object.values(els).concat(radios).forEach(wire);
  const sent: Array<Record<string, unknown>> = [];
  const document = {
    getElementById: (id: string) => els[id] ?? null,
    querySelectorAll: (sel: string) => (sel === 'input[name="dx-rating"]' ? radios : []),
    querySelector: () => null,
  };
  const script = decisionScript('ready');
  runInNewContext(script, { document, vscode: { postMessage: (m: Record<string, unknown>) => sent.push(JSON.parse(JSON.stringify(m))) }, Array, Number });
  const fire = (el: StubEl, type: string) => (el.listeners[type] ?? []).forEach((f) => f());
  return { els, radios, sent, fire };
}

suite('reason field (bw-xjhp.2): hidden until Reject with reason or Accept and defer is chosen', () => {
  const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-r', { acceptanceCriteria: '1. [review] looks right' }), demoMedia: [] }, undefined, 'n0nce');

  test('the Reason textarea is hidden when the page opens, and the verb is not sent by the first click', () => {
    for (const verb of ['btn-reject', 'btn-defer']) {
      const p = stubPage(html, ['reason', 'dx-note', 'hint', 'btn-reject', 'btn-defer', 'btn-merge']);
      assert.strictEqual(p.els.reason.hidden, true, 'hidden at first');
      p.fire(p.els[verb], 'click');
      assert.strictEqual(p.els.reason.hidden, false, `${verb} reveals it`);
      assert.strictEqual(p.els.reason.focused, true, `${verb} focuses it`);
      assert.deepStrictEqual(p.sent, [], 'nothing sent without a reason');
    }
  });

  test('an empty reason is still refused on a later click, and the verb is sent once a reason is typed', () => {
    const p = stubPage(html, ['reason', 'dx-note', 'hint', 'btn-reject', 'btn-defer', 'btn-merge']);
    p.fire(p.els['btn-reject'], 'click');
    p.fire(p.els['btn-reject'], 'click');
    assert.deepStrictEqual(p.sent, [], 'still refused');
    assert.match(p.els.hint.textContent, /reason is required/i);
    p.els.reason.value = 'wrong approach';
    p.fire(p.els['btn-reject'], 'click');
    assert.deepStrictEqual(p.sent, [{ type: 'reject', reason: 'wrong approach' }]);
    p.fire(p.els['btn-defer'], 'click');
    assert.deepStrictEqual(p.sent[1], { type: 'acceptAndDefer', deferred: [], approved: [], notRight: [], reason: 'wrong approach' });
  });

  test('a redraw keeps a revealed Reason field and its text (pageState)', () => {
    const { pageStateScript, parsePageState } = require('../../../views/pageState') as typeof import('../../../views/pageState');
    const { runInNewContext } = require('vm') as typeof import('vm');
    const reason = { id: 'reason', hidden: true, value: '', checked: false };
    const note = { id: 'dx-note', hidden: true, value: '', checked: false };
    const document = {
      querySelectorAll: (sel: string) => (sel === '[data-reveal]' ? [reason, note] : sel.startsWith('textarea') ? [reason, note] : []),
      getElementById: () => null, addEventListener() {}, activeElement: null,
    };
    let held: unknown = { fields: { reason: '', 'dx-note': '' }, checked: [], open: [], scroll: 0, shown: ['reason'] };
    const vscode = { getState: () => held, setState: (s: unknown) => { held = s; }, postMessage() {} };
    runInNewContext(pageStateScript(), { document, window: { scrollY: 0, scrollTo() {}, addEventListener() {} }, vscode, setTimeout, clearTimeout, Array });
    assert.strictEqual(reason.hidden, false, 'revealed while empty');
    assert.strictEqual(note.hidden, true, 'the note stays hidden');
    assert.deepStrictEqual((held as { shown: string[] }).shown, ['reason'], 'and is saved again');
    assert.deepStrictEqual(parsePageState(held)?.shown, ['reason'], 'the panel keeps it');
  });
});

suite('merge note (bw-xjhp.2): hidden until an experience rating is picked', () => {
  const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-n', { acceptanceCriteria: '1. works' }), demoMedia: [] }, undefined, 'n0nce');

  test('the note is hidden at first and appears when a rating is picked', () => {
    const p = stubPage(html, ['reason', 'dx-note', 'hint', 'btn-reject', 'btn-merge'], true);
    assert.strictEqual(p.els['dx-note'].hidden, true);
    p.fire(p.radios[3 - 1], 'change');
    assert.strictEqual(p.els['dx-note'].hidden, false);
  });

  test('Merge works with neither a rating nor a note', () => {
    const p = stubPage(html, ['reason', 'dx-note', 'hint', 'btn-reject', 'btn-merge'], true);
    p.fire(p.els['btn-merge'], 'click');
    assert.deepStrictEqual(p.sent, [{ type: 'merge', note: '', approved: [], notRight: [] }]);
  });
});

suite('merge screen checks table (bw-uerb)', () => {
  const rec = (over: Partial<RunRecord>): RunRecord => ({
    id: 'r1', check: 'verify', source: 'verify', beads: ['bw-m'], state: 'passed', startedAt: '2026-12-09T10:00:00.000Z', endedAt: '2026-12-09T10:05:00.000Z',
    commands: [
      { command: 'npm run compile', startedAt: '2026-12-09T10:00:00.000Z', endedAt: '2026-12-09T10:01:00.000Z', exitCode: 0, logLine: 1 },
      { command: 'npm test', startedAt: '2026-12-09T10:01:00.000Z', endedAt: '2026-12-09T10:05:00.000Z', exitCode: 0, logLine: 9 },
    ],
    log: 'C:/repo/.git/beadweaver/runs/r1.log', ...over,
  });
  const page = (runs: RunRecord[], checks: unknown[] = []) =>
    renderDecisionPanel({ kind: 'ready', issue: issue('bw-m', { metadata: { verify: JSON.stringify({ checks }) } }), demoMedia: [], runs }, undefined, 'n0nce');

  const cards = (html: string): string[] => html.match(/<div class="check-card[^"]*"[^>]*>[\s\S]*?<\/details><\/div><\/div>|<div class="check-card skipped">[\s\S]*?<\/div><\/div>/g) ?? [];

  test('lists each check of the Merge gate that ran, one card each, with the user\'s names', () => {
    const html = page([rec({}), rec({ id: 'r2', check: 'queue', source: 'queue', state: 'failed', log: 'C:/repo/.git/beadweaver/runs/r2.log', commands: [{ command: 'npm test', startedAt: '2026-12-09T10:06:00.000Z', endedAt: '2026-12-09T10:07:00.000Z', exitCode: 1, logLine: 1 }] })]);
    assert.strictEqual(cards(html).length, 2, 'one card per check');
    assert.ok(html.includes('Build and tests') && html.includes('Re-check'), 'each check by the name the user sees');
    assert.ok(html.includes('failed at step 1 of 1: npm test'), 'a failed check names its step');
  });

  test('each check expands to its steps, with Open Log on the header line', () => {
    const html = page([rec({})]);
    assert.ok(/<details class="merge-check"[^>]*>[\s\S]*npm run compile[\s\S]*npm test[\s\S]*<\/details>/.test(html), 'steps inside the expansion');
    const head = /<div class="check-head">[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
    assert.ok(head.includes('data-log="C:/repo/.git/beadweaver/runs/r1.log"'), 'Open Log is on the header line');
    assert.ok(html.includes('data-line="9"'), 'a step opens the log at its line');
  });

  test('a run of another bead is not listed', () => {
    const html = page([rec({}), rec({ id: 'other', beads: ['bw-x'], check: 'queue' })]);
    assert.strictEqual(cards(html).length, 1);
  });

  test('the page wires Open Log to a message', () => {
    assert.ok(decisionScript('ready').includes('openRunLog'));
  });
});

suite('merge screen skipped check (bw-uerb)', () => {
  const skip = { name: 'rerun', ok: true, detail: 'skipped: the merged tree abc123 is the tree verify already passed', skipped: true, skipReason: 'skipped: the merged tree abc123 is the tree verify already passed' };
  const html = renderDecisionPanel({ kind: 'ready', issue: issue('bw-m', { metadata: { verify: JSON.stringify({ checks: [skip] }) } }), demoMedia: [], runs: [] }, undefined);

  test('a Re-check that did not run says why, in the user\'s words', () => {
    const at = html.indexOf('class="check-card skipped"');
    assert.ok(at > 0, 'the card is there');
    const card = html.slice(at, html.indexOf('</div></div>', at));
    assert.ok(card.includes('Re-check'));
    assert.ok(card.includes('skipped: same tree as Build and tests'));
  });

  test('a skipped card has no Open Log and no steps', () => {
    const at = html.indexOf('class="check-card skipped"');
    const card = html.slice(at, html.indexOf('</div></div>', at));
    assert.ok(!card.includes('data-log'));
    assert.ok(!card.includes('<details'));
  });
});

// bw-xyyk: the Merge form says which check counts, when each ran and on what commit, and what failed.
suite('merge form checks: attempts, verdict, provenance and failures (bw-xyyk)', () => {
  const log = (id: string): string => `C:/repo/.git/beadweaver/runs/${id}.log`;
  const SCRIPT = 'node scripts/run-selected.js host ' + Array.from({ length: 22 }, (_, i) => `src/test/suite/f${i}.test.ts`).join(' ');
  const run = (over: Partial<RunRecord> & { id: string }): RunRecord => ({
    check: 'verify', source: 'verify', beads: ['bw-m'], state: 'passed', startedAt: '2026-12-10T04:58:00.000Z', endedAt: '2026-12-10T05:03:00.000Z', head: 'aaaaaaaaaaaa1111', commit: 'mmmmmmmmmmmm',
    commands: [{ command: 'npm test', startedAt: '2026-12-10T04:58:00.000Z', endedAt: '2026-12-10T05:03:00.000Z', exitCode: 0, logLine: 1 }],
    log: log(over.id), ...over,
  });
  const failedVerify = run({
    id: 'a1', state: 'failed',
    commands: [{ command: SCRIPT, startedAt: '2026-12-10T04:58:00.000Z', endedAt: '2026-12-10T05:03:00.000Z', exitCode: 1, logLine: 1, failedTests: [{ name: 'Graph fails', message: 'AssertionError: age stamp not amber yet\nsecond line' }] }],
  });
  const passedVerify = run({ id: 'a2', startedAt: '2026-12-10T05:10:00.000Z', endedAt: '2026-12-10T05:15:00.000Z' });
  const failedRecheck = run({
    id: 'a3', check: 'queue', source: 'queue', state: 'failed', startedAt: '2026-12-10T05:20:00.000Z', endedAt: '2026-12-10T05:21:00.000Z',
    commands: [{ command: SCRIPT, startedAt: '2026-12-10T05:20:00.000Z', endedAt: '2026-12-10T05:21:00.000Z', exitCode: 1, logLine: 1, failedTests: [{ name: 'Graph fails', message: 'AssertionError: age stamp not amber yet' }] }],
  });
  const gate6 = JSON.stringify({ checks: ['handoff', 'acceptance', 'merge', 'rerun', 'test-integrity', 'media'].map((name) => ({ name, ok: true, detail: '' })) });
  const page = (runs: RunRecord[], extra: Partial<DecisionData> = {}, metadata: Record<string, unknown> = { verify: gate6 }, acceptanceCriteria = '1. a') =>
    renderDecisionPanel({ kind: 'ready', issue: issue('bw-m', { acceptanceCriteria, metadata }), demoMedia: [], runs, now: Date.parse('2026-12-10T06:00:00.000Z'), ...extra }, undefined, 'n0nce');
  const cardOf = (html: string, id: string): string => {
    const at = html.indexOf(`id="run-${id}"`);
    return at < 0 ? '' : html.slice(at, html.indexOf('</details></div></div>', at));
  };

  test('lists every verify attempt in order with pass or fail and the failing tests\' names', () => {
    const html = page([passedVerify, failedVerify]);
    assert.ok(html.indexOf('id="run-a1"') > 0 && html.indexOf('id="run-a1"') < html.indexOf('id="run-a2"'), 'the failed attempt first, the later passed one after');
    assert.ok(cardOf(html, 'a1').includes('failed') && cardOf(html, 'a1').includes('<code>Graph fails</code>'), 'the failed attempt names its failing test');
    assert.ok(cardOf(html, 'a2').includes('passed'), 'the later attempt passed');
    assert.ok(cardOf(html, 'a1').includes('earlier attempt'), 'the first is marked as superseded');
  });

  test('the form opens with one verdict line: a failed Re-check after a passed Build and tests is a failed verdict, never "6 of 6"', () => {
    const html = page([passedVerify, failedRecheck]);
    const verdict = /<p class="verdict[^"]*"[^>]*>([^<]*)<\/p>/.exec(html);
    assert.ok(verdict, 'a verdict line');
    assert.match(verdict[1], /^Re-check failed at step 1 of 1/);
    assert.match(verdict[0], /class="verdict problem"/);
    assert.ok(verdict[1].includes(dateTime(Date.parse('2026-12-10T05:20:00.000Z'))) && verdict[1].includes('commit aaaaaaaaa'), 'when (date and time, in the user\'s zone) and the commit');
    assert.ok(!html.includes('6 of 6') && !html.includes('Verified:'), 'no all-gates-verified summary under a failed check');
    assert.ok(html.indexOf('class="verdict') < html.indexOf('class="check-card'), 'the verdict leads the cards');
  });

  test('a passing latest check keeps the gate summary line under its verdict', () => {
    const html = page([failedVerify, passedVerify]);
    assert.match(html, /class="verdict met"[^>]*>Build and tests passed/);
    assert.ok(html.includes('Verified: handoff, evidence, merge, rerun, integrity, media (6 of 6)'));
  });

  test('every check shows when it ran, its commit and its duration, and goes stale when the branch tip moves', () => {
    const before = page([passedVerify], { branchTip: 'aaaaaaaaaaaa1111' });
    const head = /<div class="check-head">[\s\S]*?<\/div>/.exec(before)?.[0] ?? '';
    assert.ok(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(head), 'date and time');
    assert.ok(head.includes('commit <code>aaaaaaaaa</code>'), 'commit');
    assert.ok(head.includes('5m'), 'duration');
    assert.ok(!before.includes('stale'), 'current while the tip is the one tested');
    const after = page([passedVerify], { branchTip: 'bbbbbbbbbbbb2222' });
    assert.ok(/class="problem"[^>]*>stale: the branch has moved since/.test(after), 'stale once the tip differs');
    assert.ok(/class="verdict[^"]*"[^>]*>[^<]*the branch has moved since/.test(after), 'and the verdict says so');
  });

  test('a failed check shows the failing test and its first assertion line, with the command collapsed to the script and a file count', () => {
    const html = page([failedRecheck]);
    const card = cardOf(html, 'a3');
    assert.ok(card.includes('<code>Graph fails</code>: AssertionError: age stamp not amber yet'), 'name and first assertion line');
    assert.ok(card.includes('failed at step 1 of 1: run-selected.js host (22 files)'), 'the collapsed command');
    assert.ok(!card.includes('f21.test.ts</'), 'the 22 paths are not listed in the row text');
    const failedLine = /<p class="problem">([^<]*)<\/p>/.exec(card)?.[1] ?? '';
    assert.ok(failedLine.length < 120, `the red line is short (${failedLine.length})`);
  });

  test('a criterion citing a run links to that run\'s card, and a cited agent run is labelled as one', () => {
    const agent: RunRecord = { id: 's1', check: 'session', source: 'agent', agent: true, beads: ['bw-m'], state: 'passed', startedAt: '2026-12-10T04:00:00.000Z', endedAt: '2026-12-10T04:01:00.000Z', commands: [{ command: 'npm run lint 2>&1', startedAt: '2026-12-10T04:00:00.000Z', exitCode: 0 }], log: log('s1') };
    const ac = JSON.stringify([
      { criterion: 1, met: true, evidence: 'ok', check: { command: 'npm test', exit: 0 } },
      { criterion: 2, met: true, evidence: 'ok', check: { command: 'npm run lint', exit: 0 } },
      { criterion: 3, met: true, evidence: 'ok', check: { command: 'npm run nothing', exit: 0 } },
    ]);
    const html = page([passedVerify, agent], {}, { verify: gate6, ac_evidence: ac }, '1. a\n2. b\n3. c');
    assert.ok(html.includes('href="#run-a2"'), 'the gate run the first criterion cites');
    assert.match(html, /<a class="run-link agent" href="#agent-run-s1">agent run, not evidence<\/a>/);
    assert.ok(html.includes('id="agent-run-s1"'), 'the agent run has an anchor to land on');
    assert.strictEqual((html.match(/class="run-link/g) ?? []).length, 2, 'a command no run names links nowhere');
  });

  test('a run that exited 0 but counted failures is flagged inconsistent, not shown as a plain exit 0', () => {
    const verify = JSON.stringify({ checks: [{ name: 'rerun', ok: true, detail: '', runs: [{ command: 'npm test', exitCode: 0, passing: 5071, failing: 2 }, { command: 'npm run lint', exitCode: 0, passing: 3, failing: 0 }] }] });
    const html = page([], {}, { verify });
    const rows = html.match(/<tr><td><code>[^]*?<\/tr>/g) ?? [];
    assert.ok(rows[0]?.includes('class="problem inconsistent"') && rows[0].includes('exit 0, inconsistent: the output counts 2 failing'), 'flagged');
    assert.ok(rows[1] !== undefined && !rows[1].includes('inconsistent'), 'a consistent exit 0 stays plain');
  });

  test('a run still marked running past the timeout reads as stopped responding', () => {
    const stuck = run({ id: 'z1', state: 'running', startedAt: '2026-12-10T02:00:00.000Z', endedAt: undefined, commands: [{ command: 'npm test', startedAt: '2026-12-10T02:00:00.000Z', logLine: 1 }] });
    const html = page([stuck]);
    assert.match(cardOf(html, 'z1'), /stopped responding/);
    assert.ok(!/running 3h/.test(html));
  });
});

suite('decision screen first paint (bw-jgxh): a read still under way shows a marker in its own place', () => {
  const page = (pending: DecisionData['pending'], over: Partial<Issue> = {}): string =>
    renderDecisionPanel({ kind: 'ready', issue: issue('bw-p', { title: 'Own title', metadata: { summary: 'the agent said so' }, ...over }), demoMedia: [], pending }, undefined);

  test('each read marks its own place, and the bead\'s own title and the agent\'s summary are already there', () => {
    const html = page({ epic: 'reading', demo: 'reading', runs: 'reading', cost: 'reading' });
    for (const read of ['epic', 'demo', 'runs', 'cost']) {
      assert.strictEqual(html.split(`data-read="${read}"`).length - 1, 1, `one ${read} marker`);
    }
    assert.ok(html.includes('Own title') && html.includes('the agent said so'));
    assert.ok(html.indexOf('data-read="epic"') < html.indexOf('data-read="runs"') && html.indexOf('data-read="runs"') < html.indexOf('data-read="demo"') && html.indexOf('data-read="demo"') < html.indexOf('data-read="cost"'), 'each sits in its own row, in page order: handoff, checks, demo, run details');
  });

  test('no marker once every read is done, and a bead with no demo says nothing about one (bw-dckx)', () => {
    const html = page({});
    assert.ok(!html.includes('data-read=') && !html.includes('Reading the'));
    assert.ok(!html.includes('<h2>Demo</h2>') && !html.includes('Demo:'));
  });

  test('a read that failed says it could not be read, in its own place', () => {
    const html = page({ runs: { failed: 'disk gone' } });
    assert.ok(/data-read="runs">Could not read the check runs: disk gone\./.test(html));
    assert.ok(html.includes('id="btn-merge"'), 'the form is still usable');
  });

  test('the epic marker stands in for "none recorded" only while the bead has no customer value of its own', () => {
    assert.ok(!page({ epic: 'reading' }).includes('none recorded on the bead or its epic'));
    const own = renderDecisionPanel({ kind: 'ready', issue: issue('bw-p'), demoMedia: [], pending: { epic: 'reading' } }, 'own value');
    assert.ok(own.includes('own value') && !own.includes('data-read="epic"'));
  });
});

suite('merge checks: reused result (bw-tfwx.10)', () => {
  const reusedCheck = (by: string) => ({
    name: 'rerun',
    ok: true,
    detail: 'skipped: every required validation already passed on this code, so nothing was run',
    skipped: true,
    skipReason: 'skipped: every required validation already passed on this code, so nothing was run',
    reusedResults: [{ name: 'unit tests', on: 'the merged tree 0123456789ab', by, commit: 'abcdef0123456789', logPath: 'C:/repo/.git/beadweaver/runs/u1.log' }],
  });
  const page = (check: unknown) => renderDecisionPanel({ kind: 'ready', issue: issue('bw-m', { metadata: { verify: JSON.stringify({ checks: [check] }) } }), demoMedia: [], runs: [] }, undefined, 'n0nce');

  test('a reused result is a passed row saying Beadweaver ran it at the agent\'s request, with its log', () => {
    const html = page(reusedCheck('agent'));
    const at = html.indexOf('<span class="check-name">unit tests</span>');
    assert.ok(at > 0, 'a row for the validation');
    const card = html.slice(at, html.indexOf('</details></div></div>', at));
    assert.ok(card.includes('passed'), card);
    assert.ok(card.includes("run by Beadweaver at the agent&#39;s request") || card.includes("run by Beadweaver at the agent's request"), card);
    assert.ok(card.includes('reused'), card);
    assert.ok(card.includes('data-log="C:/repo/.git/beadweaver/runs/u1.log"'), 'Open Log points at the run that did it');
  });

  test('a result the user asked for says so', () => {
    assert.ok(/at the user(&#39;|')s request/.test(page(reusedCheck('user'))));
  });
});
