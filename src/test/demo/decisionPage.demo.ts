/**
 * bw-xjhp.8: the decision page after the bw-xjhp epic, seen in a real extension host: driven by
 * scripts/demo/run-decision-page-demo.js. The real DecisionPanel opens two fixture beads at Ready to merge, in a throwaway
 * git repository created inside the isolated demo workspace (never bw-demo's live store, a real repo or the live bead
 * store): one that merges cleanly (notes, Files changed with a binary row, a diff opened from a text row, criterion 0,
 * Decide above Stats) and one that conflicts with main. Each shot is read back from the webview's own DOM before it is
 * taken. Writes docs/demos/bw-xjhp.8/ (screenshots, README.md).
 */

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
import { filesChanged } from '../../dispatch/filesChanged';
import { readGitFile } from '../../dispatch/fileDiff';
import { runGit } from '../../dispatch/mergeGit';
import { DecisionActions, DecisionPanel } from '../../views/decisionPanel';

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const DEMO = process.env.BW_DEMO_PATH ?? '';
const CLEAN = 'bw-demo-clean';
const CONFLICT = 'bw-demo-conflict';
const SCHEME = 'bwdemo-git';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

async function targets(): Promise<Target[]> {
  return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];
}

/** One DevTools-protocol call against `target` (the workbench page by default); same mechanism as decisionHandoff.demo.ts. */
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

// ---------------------------------------------------------------------------------------------------- the repository

const REPO = path.join(DEMO, '.bw-xjhp8-repo');

const git = (...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: REPO, encoding: 'utf8' });

const write = (rel: string, content: string | Buffer): void => {
  fs.mkdirSync(path.dirname(path.join(REPO, rel)), { recursive: true });
  fs.writeFileSync(path.join(REPO, rel), content);
};

// A PNG signature plus a byte that makes git treat the file as binary; two versions that differ.
const PNG_V1 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]), Buffer.from('logo v1')]);
const PNG_V2 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]), Buffer.from('logo v2, redrawn')]);

/**
 * main with a base commit; branch `bead/bw-demo-clean` changes a source file, replaces a PNG and adds a test;
 * branch `bead/bw-demo-conflict` edits a line of docs/notes.md that main then edits differently.
 */
function buildRepo(): void {
  fs.rmSync(REPO, { recursive: true, force: true });
  fs.mkdirSync(REPO, { recursive: true });
  git('init', '-q', '-b', 'main');
  write('src/views/greeting.ts', 'export const greet = () => "hi";\n');
  write('docs/notes.md', '# Notes\n\nGreeting: hi\n');
  write('assets/logo.png', PNG_V1);
  git('add', '-A');
  git('commit', '-q', '-m', 'base');

  git('checkout', '-q', '-b', 'bead/bw-demo-clean');
  write('src/views/greeting.ts', 'export const greet = (quiet = false) => (quiet ? "" : "hi");\n');
  write('src/views/greeting.test.ts', "import { greet } from './greeting';\nconsole.assert(greet(true) === '');\n");
  write('assets/logo.png', PNG_V2);
  git('add', '-A');
  git('commit', '-q', '-m', 'Add --quiet');

  git('checkout', '-q', 'main');
  git('checkout', '-q', '-b', 'bead/bw-demo-conflict');
  write('docs/notes.md', '# Notes\n\nGreeting: hello there\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'Reword the greeting note');

  git('checkout', '-q', 'main');
  write('docs/notes.md', '# Notes\n\nGreeting: howdy\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'Main rewords the greeting note too');
}

// ---------------------------------------------------------------------------------------------------- the fixtures

const CRITERIA = '1. `npm test` passes with the new --quiet tests 2. [review] Can the user silence the greeting? Yes if --quiet prints nothing. No if it still prints.';

const SUMMARY = 'Added a --quiet flag to src/views/greeting.ts that suppresses the greeting.\nWarnings and errors still print.';
const HANDOFF =
  'Summary: the flag defaults to off, so existing output is unchanged (src/views/greeting.ts:1).\n' +
  'Tests: src/views/greeting.test.ts covers both settings; the logo in assets/logo.png was redrawn at the same size.';

const verify = (merge: { ok: boolean; detail: string }) =>
  JSON.stringify({
    checks: [
      { name: 'handoff', ok: true, detail: 'handoff read back' },
      { name: 'acceptance', ok: true, detail: '2 of 2 criteria have evidence' },
      { name: 'merge', ...merge },
      { name: 'rerun', ok: true, detail: 'npm test exit 0' },
    ],
  });

function bead(id: string, title: string, branch: string, merge: { ok: boolean; detail: string }): Issue {
  const evidence = [
    {
      criterion: 1,
      met: true,
      evidence: 'npm test: the --quiet suite passes',
      points: ['`--quiet` suppresses the greeting (src/views/greeting.ts:1)', 'no flag: output unchanged'],
      check: { command: 'npm test', exit: 0 },
    },
    { criterion: 2, met: true, evidence: 'The greeting is silent with --quiet', points: ['`greet(true)` returns the empty string'], review: 'Run it with --quiet and check nothing prints.' },
  ];
  return {
    id,
    title,
    status: 'in_progress',
    priority: 2,
    issueType: 'task',
    dependencies: [],
    labels: ['dispatch-needs-merge'],
    acceptanceCriteria: CRITERIA,
    metadata: {
      git_worktree_path: REPO,
      git_branch: branch,
      ac_evidence: JSON.stringify(evidence),
      summary: SUMMARY,
      handoff: HANDOFF,
      outcome: 'done',
      verify: verify(merge),
    },
  };
}

const refuse = async () => {
  throw new Error('demo: no actions');
};
const noActions = { merge: refuse, reject: refuse, acceptAndDefer: refuse, showSession: refuse, setAside: refuse } as unknown as DecisionActions;

const steps: { title: string; shot: string; body: string }[] = [];
const readbacks: Record<string, unknown> = {};

async function shot(title: string, name: string, body: string): Promise<void> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
  steps.push({ title, shot: name, body });
}

const scrollTo = (heading: string, block = 'start'): Promise<boolean> =>
  inPanel('ac-card', `const h = [...d.querySelectorAll('h2')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(heading)})); if (!h) return false; h.scrollIntoView({ block: ${JSON.stringify(block)} }); return true;`);

/** Unfolds one row of the page (bw-dckx: Handoff, Checks, Files changed and Run details are folded when they hold no bad news). */
const openRow = (id: string): Promise<boolean> => inPanel('ac-card', `const r = d.getElementById(${JSON.stringify(`row-${id}`)}); if (!r) return false; r.open = true; return true;`);

interface PageReadback {
  notesPathActionButtons: number;
  notesFileLinks: number;
  headings: string[];
  filesRows: Array<{ path: string; binary: boolean; buttons: number; link: boolean; conflict: boolean }>;
  filesTotal: string;
  card0: string;
  checksHeading: boolean;
  reasonHidden: boolean;
  noteHidden: boolean;
  decideBeforeStats: boolean;
  mergeBeforeStats: boolean;
  statsBeforeCriteria: boolean;
  conflictLine: string;
}

const READBACK = `
  const hs = [...d.querySelectorAll('h2')];
  const h = (t) => hs.find((x) => x.textContent.trim().startsWith(t));
  const before = (a, b) => !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
  const notesEls = [...d.querySelectorAll('p.note')];
  const card0 = d.querySelector('.checks-section');
  const merge = d.getElementById('btn-merge');
  const stats = h('Run details');
  return {
    notesPathActionButtons: notesEls.reduce((n, p) => n + p.querySelectorAll('.path-act, .path-acts').length, 0),
    notesFileLinks: notesEls.reduce((n, p) => n + p.querySelectorAll('a.file-link').length, 0),
    headings: hs.map((x) => x.textContent.trim()),
    filesRows: [...d.querySelectorAll('table.files tr.file-row')].map((r) => ({
      path: (r.querySelector('.file-dir')?.textContent ?? '') + (r.querySelector('a.file-link')?.textContent ?? r.children[1].textContent.replace('conflict', '').replace(/^.*\\//, '').trim()),
      binary: /binary/.test(r.textContent),
      buttons: r.querySelectorAll('.path-act').length,
      link: !!r.querySelector('a.file-link'),
      conflict: r.classList.contains('conflicted'),
    })),
    filesTotal: d.querySelector('.files-total')?.textContent ?? '',
    card0: card0 ? card0.textContent.replace(/\\s+/g, ' ').trim() : '',
    checksHeading: hs.some((x) => x.textContent.trim() === 'Checks'),
    reasonHidden: !!d.getElementById('reason')?.hidden,
    noteHidden: !!d.getElementById('dx-note')?.hidden,
    decideBeforeStats: before(h('Decide'), stats),
    mergeBeforeStats: before(merge, stats),
    statsBeforeCriteria: before(stats, h('Acceptance criteria')),
    conflictLine: d.querySelector('.conflict-line')?.textContent ?? '',
  };`;

function show(id: string, issue: Issue): DecisionPanel {
  return DecisionPanel.show(
    id,
    {
      backend: { show: async () => issue },
      actions: noActions,
      report: () => undefined,
      repoRoot: () => REPO,
      filesChanged: (input) => filesChanged(runGit, REPO, { ...input, mainRef: 'main' }),
      // The diff opens the two git objects the page named, served from the throwaway repo by a provider of this demo's own.
      openDiff: (left, right, title) =>
        vscode.commands.executeCommand(
          'vscode.diff',
          left.with({ scheme: SCHEME }),
          right.with({ scheme: SCHEME }),
          title,
        ),
    },
    new vscode.EventEmitter<void>().event,
  );
}

suite('bw-xjhp.8: the decision page shows the files a bead changes and the Merge button before the statistics', function () {
  let provider: vscode.Disposable | undefined;

  suiteSetup(async function () {
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    assert.ok(DEMO, 'BW_DEMO_PATH is not set');
    buildRepo();
    provider = vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
      provideTextDocumentContent: (uri) => readGitFile(runGit, REPO, uri.query, uri.path.replace(/^\//, '')),
    });
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(3000);
  });

  suiteTeardown(() => {
    provider?.dispose();
    if (steps.length === 0) {
      return;
    }
    const md = [
      '# bw-xjhp.8: decide on a merge at a glance',
      '',
      'Captured by `npm run demo:decision-page`: the real `DecisionPanel` in a downloaded VS Code (Dark Modern), opened on two fixture beads at Ready to merge.',
      '',
      '## What was set up',
      '',
      '- **Workspace:** a fresh, isolated `bw-demo` created by the runner in a throwaway directory with a throwaway VS Code profile. It is not the live `bw-demo` store, a real repo or `~/.claude`. The fixture beads are passed to the panel in memory; nothing is written to any bead store.',
      '- **A throwaway git repository** inside that workspace: `main`, a branch that edits a source file, replaces a PNG and adds a test (merges cleanly), and a branch that edits a line `main` has also edited (conflicts). The Files changed list is the real `filesChanged` read of that repository; the diff is the real git objects.',
      '- **Before each shot** the webview DOM is read back and asserted (below).',
      '',
      '```',
      JSON.stringify(readbacks, null, 2),
      '```',
      '',
      '## What each file shows',
      '',
      ...steps.flatMap((s, i) => [`### ${i + 1}. ${s.title}: \`screenshots/${s.shot}.png\``, '', s.body, '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'README.md'), md);
  });

  test('a bead that merges cleanly: notes, files, a diff, criterion 0, Decide above Stats', async () => {
    show(CLEAN, bead(CLEAN, 'Add a --quiet flag', 'bead/bw-demo-clean', { ok: true, detail: 'merges cleanly with main' }));
    await sleep(6000); // the page, then the git read and its redraw
    const r = await inPanel<PageReadback>('ac-card', READBACK);
    readbacks[CLEAN] = r;

    assert.strictEqual(r.notesPathActionButtons, 0, 'no path in the agent notes carries buttons');
    assert.ok(r.notesFileLinks >= 2, `the notes link their paths plainly (${r.notesFileLinks})`);
    assert.deepStrictEqual(r.filesRows.map((f) => f.path).sort(), ['assets/logo.png', 'src/views/greeting.test.ts', 'src/views/greeting.ts']);
    const logo = r.filesRows.find((f) => f.path === 'assets/logo.png');
    assert.ok(logo?.binary && logo.buttons === 2 && !logo.link, 'the binary row has two buttons and no link');
    assert.ok(r.filesRows.filter((f) => !f.binary).every((f) => f.link && f.buttons === 0), 'a text row is a link with no buttons');
    assert.ok(r.card0 !== '', 'the check results are in the Checks section');
    assert.strictEqual(r.checksHeading, true, 'Checks is its own row, not card #0 of Acceptance criteria (bw-xyyk, bw-dckx)');
    assert.ok(r.reasonHidden && r.noteHidden, 'the Reason and Note fields are hidden');
    assert.ok(r.decideBeforeStats && r.mergeBeforeStats, 'Decide and Merge sit above Stats');
    assert.strictEqual(r.statsBeforeCriteria, false, 'statistics do not sit above the criteria');
    assert.strictEqual(r.conflictLine, '', 'a clean bead shows no conflict line');

    await inPanel('ac-card', 'window.scrollTo(0, 0); return true;');
    await sleep(800);
    await shot('The decision block, then the details folded', '00-decision-block', 'The page opens on one block: the title, the agent\'s summary, three verdict lines and the buttons. Under it, Acceptance criteria shows every criterion; Handoff, Checks, Files changed and Run details are one line each (bw-dckx).');
    await openRow('handoff');
    await openRow('checks');
    await openRow('files');
    await scrollTo('Handoff');
    await sleep(800);
    await shot('The agent\'s notes as paragraphs with plain path links', '01-agent-notes', 'The summary and the handoff are one paragraph per line. A path such as `src/views/greeting.ts:1` is a plain link; none of them carries Reveal or Copy buttons.');
    await scrollTo('Files changed');
    await sleep(800);
    await shot('Files changed, with a binary row', '02-files-changed', 'The list comes from git, not from the agent\'s text: two text rows with their line counts and a binary row (`assets/logo.png`) with its Reveal in File Explorer and Copy full path buttons. A text row has no buttons; its name opens the diff.');
    await scrollTo('Checks');
    await sleep(800);
    await shot('The Checks section holds the check results', '03-checks-section', 'The checks are their own row under Acceptance criteria (bw-xyyk, bw-dckx), not card #0 of it.');
    await inPanel('ac-card', 'window.scrollTo(0, 0); return true;');
    await sleep(800);
    await shot('Decide above Stats, with no Reason or Note fields', '04-decide-above-stats', 'Merge and the other verbs come before Stats. The Reason and Note fields are not on the page until Reject or a rating asks for them.');

    // Open the diff from a text row last: it leaves a diff editor in front of the page.
    await scrollTo('Files changed');
    await inPanel('ac-card', `d.querySelector('table.files a.file-link[data-path="src/views/greeting.ts"]').click(); return true;`);
    await sleep(3500);
    await shot('A diff opened from a text row', '05-diff-from-row', 'Clicking `greeting.ts` opened what Merge will change in it: the target tip on the left, the trial merge result on the right.');
  });

  test('a bead that conflicts with the target branch', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(1500);
    show(CONFLICT, bead(CONFLICT, 'Reword the greeting note', 'bead/bw-demo-conflict', { ok: false, detail: 'conflicts with main in docs/notes.md' }));
    await sleep(6000);
    const r = await inPanel<PageReadback>('ac-card', READBACK);
    readbacks[CONFLICT] = r;
    assert.ok(/conflicts with/.test(r.conflictLine), `the page says the bead conflicts (${r.conflictLine})`);
    assert.ok(r.filesRows.some((f) => f.path === 'docs/notes.md' && f.conflict), 'the conflicting file is marked in the list');

    await inPanel('ac-card', 'window.scrollTo(0, 0); return true;');
    await sleep(800);
    await shot('A second bead that conflicts with the target branch', '06-conflict', 'The page opens with the conflict named, and `docs/notes.md` is marked `conflict` in Files changed. Merge will send the conflict to the bead\'s session to resolve.');
  });
});
