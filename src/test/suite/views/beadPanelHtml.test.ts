import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { renderBeadPanel } from '../../../views/beadPanelHtml';

function issue(over: Partial<Issue> = {}): Issue {
  return { id: 'bw-1', title: 'Title', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}
const render = (i: Issue, changedFiles?: string[]) => renderBeadPanel({ kind: 'bead', issue: i, changedFiles });

const EVIL = '<img src=x onerror=alert(1)> & "q"';
const ESCAPED = '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;';

suite('renderBeadPanel', () => {
  test('shows id, title, status, priority, type, assignee, description, criteria, notes', () => {
    const html = render(
      issue({ title: 'My title', status: 'in_progress', priority: 1, issueType: 'feature', assignee: 'Ann', description: 'DESC', acceptanceCriteria: 'AC one', notes: 'NOTE' }),
    );
    for (const want of ['bw-1', 'My title', 'in_progress', 'P1', 'feature', 'Ann', 'DESC', 'AC one', 'NOTE']) {
      assert.ok(html.includes(want), `html contains ${want}`);
    }
  });

  test('every field is HTML-escaped, including handoff, footprint, labels, dependencies and metadata', () => {
    const html = render(
      issue({
        id: 'bw-1',
        title: EVIL,
        assignee: EVIL,
        description: EVIL,
        acceptanceCriteria: EVIL,
        notes: EVIL,
        parent: EVIL,
        labels: [EVIL, 'dispatch-running'],
        dependencies: [{ dependsOnId: EVIL, type: EVIL }],
        metadata: {
          outcome: EVIL,
          summary: EVIL,
          question: EVIL,
          handoff: EVIL,
          tests_touched: JSON.stringify([{ test: EVIL, reason: EVIL }]),
          ac_evidence: JSON.stringify([{ criterion: 1, met: false, evidence: EVIL }]),
          footprint: JSON.stringify([EVIL]),
          verify: EVIL,
          other_key: EVIL,
          [EVIL]: 'v',
        },
      }),
      [EVIL],
    );
    assert.ok(!html.includes('<img'), 'no raw tag anywhere');
    assert.ok(!html.includes('onerror=alert(1)>'), 'no unescaped handler');
    assert.ok(html.split(ESCAPED).length > 15, 'escaped form appears for each field');
  });

  test('no handoff: says so, and nothing else breaks', () => {
    const html = render(issue());
    assert.ok(html.includes('No handoff recorded'));
    assert.ok(html.includes('No footprint declared'));
    assert.ok(html.includes('No verify results recorded'));
    assert.ok(!html.includes('undefined') && !html.includes('null'));
  });

  test('missing description, criteria and notes render as nothing rather than "undefined"', () => {
    const html = render(issue());
    assert.ok(!html.includes('undefined'));
    assert.ok(html.includes('No acceptance criteria'));
  });

  test('handoff: outcome, summary, handoff text, tests touched and per-criterion evidence', () => {
    const html = render(
      issue({
        acceptanceCriteria: 'first\nsecond',
        metadata: {
          outcome: 'done',
          summary: 'SUM',
          handoff: 'HAND',
          tests_touched: JSON.stringify([{ test: 'a.test.ts', reason: 'renamed' }]),
          ac_evidence: JSON.stringify([
            { criterion: 1, met: true, evidence: 'ran npm test' },
            { criterion: 2, met: false, evidence: 'not done' },
          ]),
        },
      }),
    );
    for (const want of ['done', 'SUM', 'HAND', 'a.test.ts', 'renamed', 'ran npm test', 'not done']) {
      assert.ok(html.includes(want), `html contains ${want}`);
    }
    assert.ok(html.includes('class="met"') && html.includes('class="unmet"'), 'met and not-met are distinguishable');
  });

  test('a needs-input handoff shows its question', () => {
    const html = render(issue({ metadata: { outcome: 'needs-input', question: 'Which db?' } }));
    assert.ok(html.includes('Which db?'));
  });

  test('malformed handoff metadata is shown as a problem', () => {
    const html = render(issue({ metadata: { outcome: 'done', ac_evidence: '{oops' } }));
    assert.ok(html.includes('ac_evidence is not valid JSON'));
  });

  test('dispatch label, other labels and dependencies are listed', () => {
    const html = render(issue({ labels: ['dispatch-needs-merge', 'area-ui'], dependencies: [{ dependsOnId: 'bw-0', type: 'blocks' }] }));
    for (const want of ['dispatch-needs-merge', 'area-ui', 'bw-0', 'blocks']) {
      assert.ok(html.includes(want), `html contains ${want}`);
    }
  });

  test('footprint vs changed files: inside and outside are separated', () => {
    const html = render(issue({ metadata: { footprint: '["src/views/beadPanel*"]' } }), ['src/views/beadPanel.ts', 'src/extension.ts']);
    assert.ok(html.includes('src/views/beadPanel*'));
    assert.ok(/outside[\s\S]*src\/extension\.ts/i.test(html));
    assert.ok(/inside[\s\S]*src\/views\/beadPanel\.ts/i.test(html));
  });

  test('footprint with unknown changed files says so; an invalid footprint shows the reason', () => {
    assert.ok(render(issue({ metadata: { footprint: '["src/a"]' } })).includes('Changed files not available'));
    assert.ok(render(issue({ metadata: { footprint: '["../x"]' } })).includes('must be relative to the repo root'));
  });

  test('verify results are shown when recorded', () => {
    assert.ok(render(issue({ metadata: { verify: '12 pass, 0 fail' } })).includes('12 pass, 0 fail'));
  });

  test('a message state renders only the message, escaped', () => {
    const html = renderBeadPanel({ kind: 'message', text: EVIL });
    assert.ok(html.includes(ESCAPED) && !html.includes('<img'));
  });

  test('CSP allows no script at all and no remote sources', () => {
    const html = render(issue());
    assert.ok(html.includes(`default-src 'none'`));
    assert.ok(!/<script/.test(html));
    assert.ok(!/https?:\/\//.test(html));
  });
});
