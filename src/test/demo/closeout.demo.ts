/**
 * The epic close-out panel (bw-msxj.2), seen in a real extension host: driven by scripts/demo/run-closeout-demo.js.
 * A fixture epic (three criteria; children with close reasons, merged commits, verification, ac_evidence, a demo
 * screenshot, a deferred follow-up; one child naming no criterion) is gathered by the real `gatherEvidence` against a
 * folder inside the isolated demo workspace, and the real CloseoutPanel renders it. Each shot is read back from the
 * webview's own DOM before it is taken. Writes docs/demos/bw-msxj.2/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { gatherEvidence, RawBead, sourceFromBeads } from '../../closeout/evidence';
import { CloseoutPanel } from '../../views/closeoutPanel';
import { CloseoutReasoning } from '../../closeout/reason';

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const DEMO = process.env.BW_DEMO_PATH ?? '';
const EPIC = 'demo-export';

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

const SHA1 = '3f9c2a71d4e8b05c6a1f2e3d4c5b6a7980f1e2d3';
const SHA2 = '8b7a6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b';

/** A small valid PNG standing in for the demo screenshot a child left: a menu-like mock, 240x80, so the embedded image is visible. */
function menuPng(): Buffer {
  const w = 240;
  const h = 80;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const row = Math.floor(y / 20) % 4;
      const hi = row === 1 && x > 8 && x < 200;
      const o = y * (w * 3 + 1) + 1 + x * 3;
      [raw[o], raw[o + 1], raw[o + 2]] = hi ? [38, 99, 170] : y % 20 === 0 ? [90, 90, 90] : [45, 45, 48];
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', require('zlib').deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A repo folder inside the demo workspace: the demo screenshot one child left, and the spec page the epic names. */
function fixtureRepo(): string {
  const repo = path.join(DEMO, '.bw-msxj2-fixture');
  fs.mkdirSync(path.join(repo, 'docs', 'demos', `${EPIC}.1`, 'screenshots'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs', 'demos', `${EPIC}.1`, 'screenshots', 'export-menu.png'), menuPng());
  fs.mkdirSync(path.join(repo, 'docs', 'design'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs', 'design', 'export.md'), '# Export\n\nCSV export from the issue list.\n\n## Scheduled exports *(not built)*\n');
  return repo;
}

function fixtureBeads(): RawBead[] {
  const evidence = (n: number, text: string) => JSON.stringify([{ criterion: n, met: true, evidence: text }]);
  return [
    {
      id: EPIC,
      title: 'Export the issue list to CSV',
      issue_type: 'epic',
      status: 'open',
      description: 'Customer value: a lead can hand the backlog to finance without copy-paste. Spec: docs/design/export.md.',
      acceptance_criteria: '1. Export… on the issue list writes a CSV of the visible rows\n2. The CSV opens in Excel with UTF-8 titles intact\n3. A large list (5,000 rows) exports in under 2 s',
    },
    {
      id: `${EPIC}.1`,
      title: 'Export… menu item writes the visible rows (AC1)',
      issue_type: 'task',
      status: 'closed',
      parent: EPIC,
      close_reason: `Merged to main in ${SHA1} by the merge queue (squash). npm test exit 0 (3261 passing).`,
      metadata: { merged_commit: SHA1, ac_evidence: evidence(1, 'exportCsv.test.ts: 6 passing, visible rows only, filters respected') },
    },
    {
      id: `${EPIC}.2`,
      title: 'UTF-8 BOM so Excel reads titles (AC2)',
      issue_type: 'task',
      status: 'closed',
      parent: EPIC,
      close_reason: `Merged to main in ${SHA2} by the merge queue (squash).`,
      metadata: {
        merged_commit: SHA2,
        ac_evidence: evidence(2, 'csvEncoding.test.ts: a title with é and 漢字 round-trips; BOM present'),
        review_approval: JSON.stringify({ criteria: [2], by: 'george', at: '2026-10-24T10:00:00Z', deferred: { '2': `${EPIC}.4` } }),
      },
    },
    {
      id: `${EPIC}.3`,
      title: 'Streamed writer for large lists (AC3)',
      issue_type: 'task',
      status: 'in_progress',
      parent: EPIC,
    },
    {
      id: `${EPIC}.4`,
      title: 'Follow-up: open the CSV in Excel on macOS',
      issue_type: 'task',
      status: 'open',
      parent: EPIC,
      description: `Deferred from ${EPIC}.2 at Merge: the macOS check`,
    },
    {
      id: `${EPIC}.5`,
      title: 'Tidy the list toolbar',
      issue_type: 'chore',
      status: 'closed',
      parent: EPIC,
      close_reason: 'Done: toolbar buttons regrouped.',
    },
  ];
}

interface Readback {
  cards: { ac: string; text: string; status: string; children: string[] }[];
  unmapped: string[];
  followUps: string[];
  notBuilt: string[];
}

const READBACK = `
  const cards = [...d.querySelectorAll('.ac-card')];
  const rowIds = (el) => el ? [...el.querySelectorAll('tr td:first-child code')].map((c) => c.textContent) : [];
  const after = (title) => { const h = [...d.querySelectorAll('h2')].find((x) => x.textContent === title); return h ? h.nextElementSibling : null; };
  return {
    cards: cards.map((c) => ({ ac: c.getAttribute('data-ac'), text: (c.querySelector('.ac-text') || {}).textContent, status: (c.querySelector('.status') || {}).textContent, children: rowIds(c.querySelector('table.children')) })),
    unmapped: rowIds(after('Not mapped to a criterion')),
    followUps: rowIds(after('Open follow-ups')),
    notBuilt: [...d.querySelectorAll('table.notbuilt td:first-child')].map((t) => t.textContent),
  };`;

const steps: { title: string; shot: string; body: string }[] = [];

async function shot(title: string, name: string, body: string): Promise<void> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
  steps.push({ title, shot: name, body });
}

suite('bw-msxj.2: the close-out panel shows an epic\'s evidence per acceptance criterion', function () {
  let readback: Readback | undefined;

  suiteSetup(async function () {
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    assert.ok(DEMO, 'BW_DEMO_PATH is not set');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(3000);
  });

  test('the panel: one card per criterion with its children as a table, then unmapped, follow-ups, not built', async () => {
    const repo = fixtureRepo();
    const source = sourceFromBeads(fixtureBeads());
    const p = CloseoutPanel.show(EPIC, { gather: async (id) => gatherEvidence(id, source, { repoRoot: repo }) });
    await p.rendered;
    await sleep(3000);
    readback = await inPanel<Readback>('ac-card', READBACK);
    assert.deepStrictEqual(
      readback.cards.map((c) => [c.ac, c.children]),
      [
        ['1', [`${EPIC}.1`]],
        ['2', [`${EPIC}.2`]],
        ['3', [`${EPIC}.3`]],
      ],
    );
    assert.deepStrictEqual(readback.cards.map((c) => c.status), ['1 of 1 closed', '1 of 1 closed', '0 of 1 closed']);
    assert.deepStrictEqual(readback.unmapped, [`${EPIC}.4`, `${EPIC}.5`]);
    assert.deepStrictEqual(readback.followUps, [`${EPIC}.4`]);
    assert.deepStrictEqual(readback.notBuilt, ['docs/design/export.md:5']);

    // The whole page fits on one screen, so one shot shows every section.
    await shot(
      'Each criterion with the children serving it, then what no criterion claims',
      '01-closeout-panel',
      "Close-out Review… on an epic opens this panel. Each acceptance criterion is a card: its text, how many of the children serving it are closed, and those children as a table — status, close reason, merged commit, and the evidence the scripts found (verification sentences from the close reason, the child's own ac_evidence, its demo media). AC2 also lists the follow-up deferred at its Merge. Below the criteria: children that name no criterion (for the human to place), follow-ups still open, and the \"(not built)\" markers on the spec pages the epic names.",
    );
  });

  test('the report: per criterion the case for, the case against and the verdict, with evidence inline (bw-msxj.8)', async () => {
    const repo = fixtureRepo();
    const source = sourceFromBeads(fixtureBeads());
    const shotPng = `docs/demos/${EPIC}.1/screenshots/export-menu.png`;
    const reasoning: CloseoutReasoning = {
      for: {
        ok: true,
        source: 'agent:reasoner-for:demo',
        cases: [
          { n: 1, points: [{ text: 'exportCsv.test.ts: 6 passing, visible rows only, filters respected', ref: 'src/exportCsv.test.ts' }, { text: 'The Export… menu item as merged', ref: shotPng }] },
          { n: 2, points: [{ text: 'A title with é and 漢字 round-trips and the BOM is present', ref: 'src/csvEncoding.test.ts' }] },
        ],
      },
      against: {
        ok: true,
        source: 'agent:reasoner-against:demo',
        cases: [
          { n: 2, points: [{ text: 'Only checked by test; nobody opened the file in Excel (the macOS check was deferred)' }] },
          { n: 3, points: [{ text: 'The streamed-writer child is still in progress; no timing was recorded' }] },
        ],
      },
      verdicts: [
        { n: 1, verdict: 'met', reasoning: 'Merged, tested, and the menu item is shown.', evidence: [{ text: 'The Export… menu item as merged', ref: shotPng }] },
        { n: 2, verdict: 'unclear', reasoning: 'The encoding is tested, but the criterion says it opens in Excel and nothing shows that; the deferred follow-up is still open.', evidence: [] },
        { n: 3, verdict: 'not met', reasoning: 'No merged work and no measurement for the 2 s target.', evidence: [] },
      ],
    };
    const p = CloseoutPanel.show(EPIC, { gather: async (id) => gatherEvidence(id, source, { repoRoot: repo }), repoRoot: () => repo, reasoning: async () => reasoning });
    await p.rendered;
    await sleep(3000);
    const verdicts = await inPanel<string[]>('data-verdict', "return [...d.querySelectorAll('.verdict')].map((v) => v.getAttribute('data-verdict'));");
    assert.deepStrictEqual(verdicts, ['met', 'unclear', 'not met']);
    await shot(
      'Each criterion: both cases, the verdict, and the evidence inline',
      '02-closeout-report',
      'With a saved report the cards also show the case for closing and the case against, side by side, then the synthesized verdict with its reasoning and the evidence it cites; a cited screenshot is embedded in the card. AC2 is "unclear" and says why instead of passing. A bar shows how many of the children serving the criterion are closed, and Re-run (top) asks the reasoners for a fresh report.',
    );
  });

  suiteTeardown(() => {
    if (steps.length === 0) {
      return;
    }
    const md = [
      '# bw-msxj.8: the epic close-out panel with the report',
      '',
      "Close-out Review… (on any epic row of the sidebar or the Dispatch panel, any time) opens a panel rendering the epic's close-out evidence bundle (bw-msxj.1) per acceptance criterion, as tables.",
      '',
      'Captured by `npm run demo:closeout`: the real `CloseoutPanel` in a downloaded VS Code (default dark theme), over a bundle the real `gatherEvidence` built from a fixture epic and a fixture repo folder inside the isolated demo workspace. Before the shots the webview DOM is read back:',
      '',
      '```',
      JSON.stringify(readback, null, 2),
      '```',
      '',
      ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', s.body, '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), md);
  });
});
