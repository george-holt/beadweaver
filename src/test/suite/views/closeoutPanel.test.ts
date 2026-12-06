import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { CloseoutBundle, ChildEvidence } from '../../../closeout/evidence';
import { CloseoutPanel } from '../../../views/closeoutPanel';
import { renderCloseoutPanel } from '../../../views/closeoutHtml';
import { CloseoutReasoning } from '../../../closeout/reason';

const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function child(id: string, over: Partial<ChildEvidence> = {}): ChildEvidence {
  return { id, title: `Child ${id}`, status: 'closed', demoMedia: [], verification: [], acEvidence: [], deferredFollowUps: [], ...over };
}

/** A bundle as gatherEvidence emits it: AC1 served by one child, AC2 by one with a deferred follow-up, AC3 by none. */
function fixtureBundle(): CloseoutBundle {
  const deferred = { id: 'fx-epic.3', fromBead: 'fx-epic.2', criterion: 2, title: 'Rename undo', status: 'open' };
  return {
    version: 1,
    generatedAt: '2026-10-26T00:00:00.000Z',
    epic: { id: 'fx-epic', title: 'Fixture epic', status: 'open' },
    criteria: [
      {
        n: 1,
        status: 'specified',
        text: 'Widgets render',
        children: [
          child('fx-epic.1', {
            title: 'Render widgets (AC1)',
            closeReason: `Merged to main in ${SHA} by the merge queue. npm test exit 0 (1045 passing).`,
            mergedCommit: SHA,
            demoMedia: ['docs/demos/fx-epic.1/screenshots/render.png'],
            verification: ['npm test exit 0 (1045 passing).'],
            acEvidence: [{ criterion: 1, met: true, evidence: 'widgets.test.ts passes' }],
          }),
        ],
        deferredFollowUps: [],
      },
      {
        n: 2,
        status: 'specified',
        text: 'Widgets can be renamed',
        children: [child('fx-epic.2', { title: 'Rename widgets', closeReason: 'Done <b>bold</b>', deferredFollowUps: [deferred] })],
        deferredFollowUps: [deferred],
      },
      { n: 3, status: 'specified', text: 'Widgets export to <CSV>', children: [], deferredFollowUps: [] },
    ],
    unmapped: [child('fx-epic.4', { title: 'Tidy <script>alert(1)</script>', closeReason: 'Done' })],
    openFollowUps: [deferred],
    notBuilt: [{ page: 'docs/design/widgets.md', line: 5, text: '## Export *(not built)*' }],
  };
}

suite('closeoutHtml: media that is no longer kept (bw-vbsy.2)', () => {
  test('an image a report cites that is no longer on this machine shows "media no longer kept", with no <img>', () => {
    const bundle = fixtureBundle();
    const reasoning = fixtureReasoning();
    const html = renderCloseoutPanel(bundle, {
      nonce: 'n0nce',
      cspSource: 'csp',
      reasoning,
      exists: () => false,
      folderExists: () => false,
      imageSrc: () => undefined,
    });
    const ac1 = cardOf(html, 1);
    assert.ok(!html.includes('<img class="evidence-img"'), 'no broken image');
    assert.ok(ac1.includes('docs/demos/fx-epic.1/screenshots/render.png (media no longer kept)'), `the cited image says it is gone: ${ac1}`);
    assert.ok(ac1.includes('Render test passes &lt;i&gt;fast&lt;/i&gt;') && ac1.includes('Render is tested and shown.'), 'the rest of the evidence renders as before');
  });

  test('with no existence check wired, a cited image that cannot be served is not claimed gone', () => {
    const html = renderCloseoutPanel(fixtureBundle(), { reasoning: fixtureReasoning(), cspSource: 'csp', imageSrc: () => undefined });
    assert.ok(!html.includes('no longer kept'));
  });
});

/** One card's HTML, from its start to its closing marker. */
function cardOf(html: string, n: number): string {
  const start = html.indexOf(`<div class="ac-card" data-ac="${n}"`);
  assert.ok(start >= 0, `no card for AC${n}`);
  const end = html.indexOf('<!-- /ac-card -->', start);
  assert.ok(end > start, `AC${n}'s card is not closed`);
  return html.slice(start, end);
}

suite('closeout panel (bw-msxj.2)', () => {
  test('renderCloseoutPanel shows each AC as its own card, with its children and their close reasons in a table', () => {
    const html = renderCloseoutPanel(fixtureBundle());
    assert.ok(html.includes('fx-epic') && html.includes('Fixture epic'), 'the epic heads the page');
    assert.strictEqual((html.match(/<div class="ac-card"/g) ?? []).length, 3, 'one card per AC');

    const ac1 = cardOf(html, 1);
    assert.ok(ac1.includes('Widgets render'), 'AC1 text');
    assert.ok(/<table[^>]*class="children"/.test(ac1), 'children as a table');
    assert.ok(ac1.includes('fx-epic.1') && ac1.includes('Render widgets (AC1)'), 'AC1 child id and title');
    assert.ok(ac1.includes(`Merged to main in ${SHA} by the merge queue.`), 'AC1 child close reason');
    assert.ok(ac1.includes(SHA.slice(0, 8)), 'merged commit, short');
    assert.ok(ac1.includes('docs/demos/fx-epic.1/screenshots/render.png'), 'demo media path');
    assert.ok(ac1.includes('widgets.test.ts passes'), "the child's own ac_evidence");

    const ac2 = cardOf(html, 2);
    assert.ok(ac2.includes('fx-epic.2') && ac2.includes('Rename widgets'), 'AC2 child');
    assert.ok(ac2.includes('fx-epic.3') && ac2.includes('Rename undo'), 'AC2 deferred follow-up');

    const ac3 = cardOf(html, 3);
    assert.ok(ac3.includes('No child bead names this criterion'), 'AC3 says nothing serves it, not an empty table');
    assert.ok(!/<table[^>]*class="children"/.test(ac3), 'AC3 has no children table');
  });

  test('renderCloseoutPanel lists unmapped children, open follow-ups and (not built) markers', () => {
    const html = renderCloseoutPanel(fixtureBundle());
    const after = html.slice(html.lastIndexOf('<div class="ac-card"'));
    assert.ok(after.includes('Not mapped to a criterion') && after.includes('fx-epic.4'), 'unmapped children');
    assert.ok(after.includes('Open follow-ups') && after.includes('fx-epic.3'), 'open follow-ups');
    assert.ok(after.includes('docs/design/widgets.md:5') && after.includes('## Export *(not built)*'), 'not-built markers');
  });

  test('renderCloseoutPanel escapes HTML in every bead-store string', () => {
    const html = renderCloseoutPanel(fixtureBundle());
    assert.ok(!html.includes('<script>alert(1)</script>'), 'a title cannot inject a script');
    assert.ok(html.includes('Tidy &lt;script&gt;alert(1)&lt;/script&gt;'), 'the title shows escaped');
    assert.ok(!html.includes('<b>bold</b>') && html.includes('Done &lt;b&gt;bold&lt;/b&gt;'), 'a close reason is escaped');
    assert.ok(html.includes('Widgets export to &lt;CSV&gt;'), 'the criterion text is escaped');
    assert.ok(!/<script/i.test(html), 'the page runs no script at all');
    assert.ok(html.includes("default-src 'none'"), 'a locked-down CSP');
  });

  test('an epic with no recorded AC renders its explicit unspecified entry, holding every child', () => {
    const b = fixtureBundle();
    const all = b.criteria.flatMap((c) => c.children);
    b.criteria = [{ n: null, status: 'unspecified', text: '', children: all, deferredFollowUps: [] }];
    const html = renderCloseoutPanel(b);
    assert.ok(html.includes('No acceptance criteria are recorded on this epic'), 'says so, not an empty pass');
    assert.ok(html.includes('fx-epic.1') && html.includes('fx-epic.2'), 'every child still listed');
  });

  test('evidence paths (bw-fwnf): demo media, ac_evidence paths and spec pages offer Reveal and Copy path, against the repo root', async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fwnf-'));
    fs.mkdirSync(path.join(repo, 'docs', 'demos', 'fx-epic.1', 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'demos', 'fx-epic.1', 'screenshots', 'render.png'), 'png');
    fs.mkdirSync(path.join(repo, 'docs', 'design'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'design', 'widgets.md'), '# Widgets\n');
    const reports: string[] = [];
    const revealed: string[] = [];
    const copied: string[] = [];
    const b = fixtureBundle();
    b.criteria[0].children[0].acEvidence = [{ criterion: 1, met: true, evidence: 'see docs/design/widgets.md and docs/demos/fx-epic.1' }];
    const p = CloseoutPanel.show('fx-paths', {
      gather: async () => b,
      repoRoot: () => repo,
      report: (m) => reports.push(m),
      revealInOS: async (uri) => {
        revealed.push(uri.fsPath);
      },
      copyText: async (text) => {
        copied.push(text);
      },
    });
    try {
      await p.rendered;
      const html = p.panel.webview.html;
      for (const rel of ['docs/demos/fx-epic.1/screenshots/render.png']) {
        assert.ok(html.includes(`data-act="reveal" data-path="${rel}"`), `Reveal offered for ${rel}`);
        assert.ok(html.includes(`data-act="copy" data-path="${rel}"`), `Copy full path offered for ${rel}`);
      }
      // bw-xjhp.5: paths in the evidence text are quiet links.
      assert.ok(html.includes('class="file-link" data-path="docs/design/widgets.md"'), 'a text path is a link');
      assert.ok(html.includes('class="folder-link" data-path="docs/demos/fx-epic.1"'), 'a folder in the text is a reveal link');
      assert.ok(!html.includes('</a><span class="path-acts">'), 'no buttons directly after a linked text path');
      assert.ok(/<script nonce="/.test(html) && html.includes("script-src 'nonce-"), 'only a nonce-tagged script runs');

      await p.handleMessage({ type: 'revealPath', path: 'docs/demos/fx-epic.1/screenshots/render.png' });
      await p.handleMessage({ type: 'copyPath', path: 'docs/design/widgets.md' });
      await p.handleMessage({ type: 'copyPath', path: 'docs/design/gone.md' });
      assert.deepStrictEqual(revealed, [vscode.Uri.file(path.join(repo, 'docs', 'demos', 'fx-epic.1', 'screenshots', 'render.png')).fsPath]);
      assert.deepStrictEqual(copied, [path.join(repo, 'docs', 'design', 'widgets.md')]);
      assert.ok(reports.some((r) => r.startsWith('Not copied: docs/design/gone.md')), reports.join('\n'));
    } finally {
      p.panel.dispose();
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  test('CloseoutPanel.show gathers the bundle and renders it; a gather failure shows as a message', async () => {
    const asked: string[] = [];
    const p = CloseoutPanel.show('fx-epic', {
      gather: async (id) => {
        asked.push(id);
        return fixtureBundle();
      },
    });
    try {
      await p.rendered;
      assert.deepStrictEqual(asked, ['fx-epic']);
      assert.ok(p.panel.webview.html.includes('Widgets render'), p.panel.webview.html.slice(0, 200));
      assert.strictEqual(CloseoutPanel.show('fx-epic', { gather: async () => fixtureBundle() }), p, 'one tab per epic');
    } finally {
      p.panel.dispose();
    }
    const failing = CloseoutPanel.show('fx-bad', {
      gather: async () => {
        throw new Error('fx-bad: no such bead');
      },
    });
    try {
      await failing.rendered;
      assert.ok(failing.panel.webview.html.includes('fx-bad: no such bead'), failing.panel.webview.html);
    } finally {
      failing.panel.dispose();
    }
  });
});

function fixtureReasoning(): CloseoutReasoning {
  return {
    for: {
      ok: true,
      source: 'agent:reasoner-for:m',
      cases: [
        { n: 1, points: [{ text: 'Render test passes <i>fast</i>', ref: 'widgets.test.ts:10' }, { text: 'Screenshot of the widgets', ref: 'docs/demos/fx-epic.1/screenshots/render.png' }] },
        { n: 2, points: [{ text: 'Rename child closed' }] },
      ],
    },
    against: { ok: true, source: 'agent:reasoner-against:m', cases: [{ n: 1, points: [{ text: 'No test for empty list' }] }, { n: 3, points: [{ text: 'No child serves export' }] }] },
    verdicts: [
      { n: 1, verdict: 'met', reasoning: 'Render is tested and shown.', evidence: [{ text: 'Screenshot of the widgets', ref: 'docs/demos/fx-epic.1/screenshots/render.png' }] },
      { n: 2, verdict: 'unclear', reasoning: 'Only a close reason, no test.', evidence: [] },
      { n: 3, verdict: 'not met', reasoning: 'Nothing serves it.', evidence: [] },
    ],
  };
}

suite('closeout outcomes panel (bw-msxj.10)', () => {
  test('an outcome message asks the human; a no writes nothing, a yes writes and re-renders', async () => {
    const reports: string[] = [];
    const writes: string[] = [];
    let ac = '1. first\n2. second';
    const outcomes = {
      show: async () => ({ id: 'fx-out', title: 't', status: 'open', priority: 2, issueType: 'epic', acceptanceCriteria: ac, dependencies: [] }),
      updateText: async (_id: string, _f: string, v: string) => {
        writes.push(v);
        ac = v;
      },
      setParent: async () => undefined,
      create: async () => {
        throw new Error('unused');
      },
    };
    let answer = false;
    let gathers = 0;
    const p = CloseoutPanel.show('fx-out', {
      gather: async () => {
        gathers++;
        return fixtureBundle();
      },
      report: (m) => reports.push(m),
      outcomes,
      confirm: async () => answer,
    });
    try {
      await p.rendered;
      await p.handleMessage({ type: 'editCriterion', n: 2, text: 'second, reworded' });
      assert.deepStrictEqual(writes, [], 'no write without a yes');
      assert.ok(reports.some((m) => m.startsWith('Not done')));
      answer = true;
      const before = gathers;
      await p.handleMessage({ type: 'editCriterion', n: 2, text: 'second, reworded' });
      assert.deepStrictEqual(writes, ['1. first\n2. second, reworded']);
      assert.ok(gathers > before, 'the panel re-gathered to show the outcome');
    } finally {
      p.panel.dispose();
    }
  });
});

suite('closeout panel verdict (bw-msxj.8)', () => {
  test('each AC renders both cases, the verdict and its inline evidence; images use the webview URI', () => {
    const html = renderCloseoutPanel(fixtureBundle(), {
      reasoning: fixtureReasoning(),
      cspSource: 'vscode-resource:',
      imageSrc: (ref) => (ref.endsWith('render.png') ? 'https://file+.vscode-resource.vscode-cdn.net/render.png' : undefined),
    });
    const ac1 = cardOf(html, 1);
    assert.ok(ac1.includes('Case for closing') && ac1.includes('Case against closing'), 'both cases');
    assert.ok(ac1.includes('Render test passes &lt;i&gt;fast&lt;/i&gt;') && ac1.includes('widgets.test.ts:10'), 'case-for point, escaped, with its ref');
    assert.ok(ac1.includes('No test for empty list'), 'case-against point');
    assert.ok(ac1.includes('data-verdict="met"') && ac1.includes('Render is tested and shown.'), 'verdict and reasoning');
    assert.ok(ac1.includes('<img class="evidence-img" src="https://file+.vscode-resource.vscode-cdn.net/render.png"'), 'image embedded via the webview URI');
    assert.ok(html.includes("img-src vscode-resource:;"), 'CSP allows the webview source for images');
    assert.ok(ac1.includes('class="bar"'), 'child progress graph');
    const ac2 = cardOf(html, 2);
    assert.ok(ac2.includes('data-verdict="unclear"') && ac2.includes('Verdict: unclear') && ac2.includes('Only a close reason'), 'unclear is stated, not hidden');
    assert.ok(cardOf(html, 3).includes('data-verdict="not met"') && cardOf(html, 3).includes('No child serves export'), 'AC3 not met with its case');
  });

  test('a failed reasoner and a missing verdict read as such, never as met; no report says so', () => {
    const r = fixtureReasoning();
    r.against = { ok: false, error: 'agent timed out' };
    r.verdicts = [];
    r.synthError = 'synth failed';
    const html = renderCloseoutPanel(fixtureBundle(), { reasoning: r });
    assert.ok(cardOf(html, 1).includes('Failed: agent timed out'));
    assert.ok(cardOf(html, 1).includes('Verdict: unclear') && cardOf(html, 1).includes('synth failed'));
    assert.ok(!html.includes('data-verdict="met"'));
    assert.ok(renderCloseoutPanel(fixtureBundle()).includes('No report yet'));
  });

  test('the panel loads the saved report, offers Re-run, and re-renders after it', async () => {
    let current: CloseoutReasoning | undefined;
    let runs = 0;
    const reports: string[] = [];
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-msxj8-'));
    const p = CloseoutPanel.show('fx-verdict', {
      gather: async () => fixtureBundle(),
      repoRoot: () => repo,
      report: (m) => reports.push(m),
      reasoning: async () => current,
      rerun: async () => {
        runs++;
        current = fixtureReasoning();
      },
    });
    try {
      await p.rendered;
      assert.ok(p.panel.webview.html.includes('No report yet') && p.panel.webview.html.includes('data-act="rerun"'));
      await p.handleMessage({ type: 'rerun' });
      assert.strictEqual(runs, 1);
      assert.ok(p.panel.webview.html.includes('Case for closing') && p.panel.webview.html.includes('Render is tested and shown.'));
    } finally {
      p.panel.dispose();
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});
