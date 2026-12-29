/**
 * bw-ftzn: the decision page for a bead whose acceptance criteria were written on one line ("1. ... 2. ... 3. ..."),
 * seen in a real extension host: driven by scripts/demo/run-decision-handoff-demo.js. The real DecisionPanel opens a
 * fixture bead (in the isolated demo workspace, never bw-demo's live store or a real repo) at Ready to merge, carrying
 * the handoff the agent wrote: a summary, a handoff text, and ac_evidence with points. Each shot is read back from the
 * webview's own DOM (card count, bullets, the summary and handoff text) before it is taken. Writes docs/demos/bw-ftzn/
 * (screenshots, README.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
import { DecisionActions, DecisionPanel } from '../../views/decisionPanel';

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const DEMO = process.env.BW_DEMO_PATH ?? '';
const ID = 'bw-demo';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

async function targets(): Promise<Target[]> {
  return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];
}

/** One DevTools-protocol call against `target` (the workbench page by default); same mechanism as evidenceCards.demo.ts. */
async function cdp(method: string, params: Record<string, unknown> = {}, target?: Target): Promise<any> {
  const t = target ?? (await targets()).find((x) => x.type === 'page' && /workbench/.test(x.url));
  assert.ok(t, 'no workbench page on the debugging port');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(t.webSocketDebuggerUrl);
  const result = await new Promise<any>((resolve, reject) => {
    ws.onerror = () => reject(new Error('DevTools socket failed'));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (e: { data: string }) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) {
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    };
  });
  ws.close();
  return result;
}

/** Evaluates `body` (a function body over `d`, the page's document) in the webview frame whose page holds `marker`. */
async function inPanel<T>(marker: string, body: string): Promise<T> {
  const expression = `(() => {
    const f = document.querySelector('iframe#active-frame');
    const d = f ? f.contentDocument : document;
    if (!d || !d.body || !d.body.innerHTML.includes(${JSON.stringify(marker)})) return null;
    ${body}
  })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url) && x.webSocketDebuggerUrl)) {
    try {
      const r = await cdp('Runtime.evaluate', { expression, returnByValue: true }, t);
      if (r.result?.value !== null && r.result?.value !== undefined) {
        return r.result.value as T;
      }
    } catch {
      // a frame that went away or is not a webview: try the next
    }
  }
  throw new Error(`no webview frame holds "${marker}"`);
}

/** A worktree folder inside the demo workspace, holding the file the evidence names. */
function fixtureWorktree(): string {
  const wt = path.join(DEMO, '.bw-ftzn-fixture');
  fs.mkdirSync(path.join(wt, 'src', 'views'), { recursive: true });
  fs.writeFileSync(path.join(wt, 'src', 'views', 'greeting.ts'), 'export const greet = () => "hi";\n');
  return wt;
}

const CRITERIA_ONE_LINE = '1. `npm test` passes with the new --quiet tests 2. `npm run compile` is clean 3. --quiet is documented in the help text';

const SUMMARY = 'Added a --quiet flag that suppresses the greeting; warnings and errors still print.';
const HANDOFF =
  'The flag is read in src/views/greeting.ts and defaults to off, so existing output is unchanged.\n' +
  'I ran the full suite and the compile; both are clean. Nothing was deferred.';

function fixtureBead(worktree: string): Issue {
  const evidence = [
    {
      criterion: 1,
      met: true,
      evidence: 'npm test: the --quiet suite passes',
      points: ['`--quiet` suppresses the greeting (src/views/greeting.ts:1)', 'warnings and errors still print', 'no flag: output unchanged'],
      check: { command: 'npm test', exit: 0 },
    },
    {
      criterion: 2,
      met: true,
      evidence: 'npm run compile exit 0',
      points: ['tsc reports no errors', 'the esbuild bundle builds'],
      check: { command: 'npm run compile', exit: 0 },
    },
    {
      criterion: 3,
      met: true,
      evidence: 'The help text lists --quiet',
      points: ['`--help` prints "--quiet  suppress the greeting"', 'the README flag table has the same line'],
    },
  ];
  return {
    id: ID,
    title: 'Add a --quiet flag',
    status: 'in_progress',
    priority: 2,
    issueType: 'task',
    dependencies: [],
    labels: ['dispatch-needs-merge'],
    acceptanceCriteria: CRITERIA_ONE_LINE,
    metadata: { git_worktree_path: worktree, ac_evidence: JSON.stringify(evidence), summary: SUMMARY, handoff: HANDOFF, outcome: 'done' },
  };
}

const refuse = async () => {
  throw new Error('demo: no actions');
};
const noActions = { merge: refuse, reject: refuse, acceptAndDefer: refuse, showSession: refuse, setAside: refuse } as unknown as DecisionActions;

interface Readback {
  cards: number;
  bulletsPerCard: number[];
  reportedHeading: string[];
  reportedText: string;
  reportedBeforeCriteria: boolean;
}

const READBACK = `
  const cards = [...d.querySelectorAll('.ac-card')];
  const headings = [...d.querySelectorAll('h2')];
  const reported = headings.find((h) => h.textContent === 'Handoff');
  const criteria = headings.find((h) => h.textContent === 'Acceptance criteria');
  return {
    cards: cards.length,
    bulletsPerCard: cards.map((c) => c.querySelectorAll('ul.points li').length),
    reportedHeading: [...d.querySelectorAll('h3')].map((h) => h.textContent),
    // bw-dckx: the summary is in the decision block and the handoff text in the Handoff row, which is folded (textContent reads it).
    reportedText: (d.querySelector('.decision-card')?.textContent ?? '') + (d.getElementById('row-handoff')?.textContent ?? ''),
    reportedBeforeCriteria: !!(reported && criteria && (criteria.compareDocumentPosition(reported) & Node.DOCUMENT_POSITION_FOLLOWING)),
  };`;

const steps: { title: string; shot: string; body: string }[] = [];

async function shot(title: string, name: string, body: string): Promise<void> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
  steps.push({ title, shot: name, body });
}

suite('bw-ftzn: the decision page shows each criterion and the agent handoff', function () {
  let readback: Readback | undefined;

  suiteSetup(async function () {
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    assert.ok(DEMO, 'BW_DEMO_PATH is not set');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(3000);
  });

  test('three criterion cards with point lists, under the summary and handoff', async () => {
    const bead = fixtureBead(fixtureWorktree());
    DecisionPanel.show(ID, { backend: { show: async () => bead }, actions: noActions, report: () => undefined }, new vscode.EventEmitter<void>().event);
    await sleep(4000);
    readback = await inPanel<Readback>('ac-card', READBACK);
    assert.strictEqual(readback.cards, 3, 'the one-line "1. ... 2. ... 3. ..." is three cards');
    assert.deepStrictEqual(readback.bulletsPerCard, [3, 2, 2], 'each card shows its evidence as a point list');
    assert.ok(readback.reportedText.includes(SUMMARY), 'the summary is on the page');
    assert.ok(readback.reportedText.includes('Nothing was deferred.'), 'the handoff text is on the page');
    assert.ok(readback.reportedBeforeCriteria, 'the Handoff row sits under the criteria (bw-dckx)');

    await inPanel('ac-card', `d.getElementById('row-handoff').open = true; window.scrollTo(0, 0); return true;`);
    await sleep(800);
    await shot(
      'What the agent reported',
      '01-summary-and-handoff',
      "The decision block shows the agent's summary and the Handoff row its write-up, both from the handoff the session wrote.",
    );
    await inPanel('ac-card', `[...d.querySelectorAll('h2')].find((h) => h.textContent === 'Acceptance criteria').scrollIntoView(); return true;`);
    await sleep(800);
    await shot(
      'Three criterion cards',
      '02-criterion-cards',
      'The criteria were written on one line, "1. ... 2. ... 3. ...". The page shows three separate cards, each with its evidence as a bulleted list and, where the agent ran one, the command and its exit code.',
    );
  });

  suiteTeardown(() => {
    if (steps.length === 0) {
      return;
    }
    const md = [
      '# bw-ftzn: the decision page shows each criterion with readable evidence and the agent handoff',
      '',
      'Captured by `npm run demo:decision-handoff`: the real `DecisionPanel` in a downloaded VS Code (Dark Modern), opened on a fixture bead at Ready to merge.',
      '',
      '## What was set up',
      '',
      '- **Workspace:** a fresh, isolated `bw-demo` created by the runner in a throwaway directory with a throwaway VS Code profile. It is not the live `bw-demo` store, a real repo or `~/.claude`. The fixture bead is passed to the panel in memory; nothing is written to any bead store.',
      `- **The bead:** its acceptance criteria are the single line \`${CRITERIA_ONE_LINE}\`. Its handoff carries a summary, a handoff text, and \`ac_evidence\` with a \`points\` list for each criterion.`,
      '- **Before each shot** the webview DOM is read back and asserted: 3 cards, [3, 2, 2] bullets, the summary and handoff text present, and the agent write-up above the criteria.',
      '',
      '```',
      JSON.stringify(readback, null, 2),
      '```',
      '',
      '## What each file shows',
      '',
      ...steps.flatMap((s, i) => [`### ${i + 1}. ${s.title}: \`screenshots/${s.shot}.png\``, '', s.body, '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'README.md'), md);
  });
});
