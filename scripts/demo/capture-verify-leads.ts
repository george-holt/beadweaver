/**
 * Demo capture for bw-xncg.6 (epic bw-xncg: the sidebar leads, never lags): a developer hands work off, and the
 * Active Beads row says at every moment that the system has the bead and what it is doing.
 *
 * A scripted `claude` (scripts/demo/fake-claude.js, so no quota is spent) works a bead whose branch will conflict
 * with main: while it is still working, this script commits a conflicting change to the same file on main. The
 * session hands off; the system verifies, finds the conflict, sends it back to the session with the rebase paused
 * (it fixes it), verifies again and the bead reaches Ready to merge. This script samples the real Active Beads
 * tree row about twice a second (its DOM, in the live window), takes a frame for the recording each time and a
 * timestamped screenshot at every change, and asserts the sequence:
 *
 *   Verifying (within 5 s of the handoff) -> Working . fixing: conflict with main -> Verifying -> Ready to merge
 *
 * with the bead never under the Needs you group.
 *
 * Not runnable on its own: scripts/demo/run-verify-leads-demo.js stages the isolated bw-demo copy, the scripted
 * claude, the settings and the one bead (BW_VERIFY_LEADS_BEAD), then builds the recording from the frames.
 *
 * Run via: npm run demo:verify-leads
 * Output:  docs/demos/bw-xncg.6/ (screenshots/, recording.mp4 or recording.gif, timeline.json)
 */
import * as assert from 'assert';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, DefaultTreeSection, ModalDialog, SideBarView, VSBrowser, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-xncg.6');
const SHOTS = path.join(OUT_DIR, 'screenshots');
const FRAMES = path.join(OUT_DIR, 'frames');
const DEMO = process.env.BW_DEMO_PATH ?? '';
const BEAD = process.env.BW_VERIFY_LEADS_BEAD ?? '';
const SHARED_FILE = process.env.BW_VERIFY_LEADS_FILE ?? 'shared_feature.py';
const BD = process.env.BW_BD_BIN || 'bd';
const SETTLE = 2000;
const WITHIN_MS = 5000;

const execFileAsync = promisify(execFile);
const sleep =(ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Phase = 'working' | 'verifying' | 'fixing' | 'ready' | 'needs-you' | 'other';

interface Sample {
  at: number;
  phase: Phase;
  group: string;
  row: string;
}

interface Bead {
  labels: string[];
  metadata: Record<string, string>;
}

function show(id: string): Bead {
  const out = execFileSync(BD, ['show', id, '--json'], { cwd: DEMO, encoding: 'utf8' });
  const v = JSON.parse(out);
  const b = Array.isArray(v) ? v[0] : v;
  return { labels: b.labels ?? [], metadata: b.metadata ?? {} };
}

/**
 * The bead as the store last told a background poller (its own async `bd show` loop): `bd` takes seconds on a busy
 * machine, and calling it in the sampling loop made samples seconds apart, so a row change was seen late.
 */
let latest: Bead = { labels: [], metadata: {} };
let polling = false;
function startPolling(id: string): void {
  polling = true;
  void (async () => {
    while (polling) {
      try {
        const { stdout } = await execFileAsync(BD, ['show', id, '--json'], { cwd: DEMO, encoding: 'utf8' });
        const v = JSON.parse(stdout);
        const b = Array.isArray(v) ? v[0] : v;
        latest = { labels: b.labels ?? [], metadata: b.metadata ?? {} };
      } catch {
        // keep the last read
      }
      await sleep(300);
    }
  })();
}
const showThrottled = (_id: string): Bead => latest;

function git(...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd: DEMO, encoding: 'utf8' });
}

/** How a row (its text) and the group it sits under read, as a phase of the story. Exported shape is the assertion's vocabulary. */
export function classify(group: string, row: string): Phase {
  // Ready to merge is a row state that sits inside the Needs you group in this tree, so the row's own words decide first.
  if (/Ready to merge/i.test(row) || /^Ready to merge/i.test(group)) return 'ready';
  if (/fixing: conflict with main/i.test(row)) return 'fixing';
  if (/Verifying/i.test(row) || /^Verifying/i.test(group)) return 'verifying';
  if (/Needs the user/i.test(row) || /^Needs the user/i.test(group)) return 'needs-you';
  if (/Working|Running|Retry|In session/i.test(row)) return 'working';
  return 'other';
}

/** The bead's row in the Active Beads pane, read from the live DOM in one call: its text and the group node above it. */
const READ_ROW = `
  const id = arguments[0];
  const pane = [...document.querySelectorAll('.pane')].find((p) => /Active Beads/i.test((p.querySelector('.pane-header') || {}).textContent || ''));
  if (!pane) return null;
  const rows = [...pane.querySelectorAll('.monaco-list-row')]
    .map((r) => ({ top: parseFloat(r.style.top || '0'), level: Number(r.getAttribute('aria-level') || '1'), text: (r.textContent || '').replace(/\\s+/g, ' ').trim() }))
    .sort((a, b) => a.top - b.top);
  const at = rows.findIndex((r) => r.text.includes(id));
  if (at < 0) {
    // Groups start collapsed: open the ones that hold something, so the bead's row is rendered next sample.
    for (const el of pane.querySelectorAll('.monaco-list-row[aria-expanded="false"]')) {
      if (!/\\(0\\)\\s*$/.test((el.textContent || '').trim())) el.querySelector('.monaco-tl-twistie')?.click();
    }
    return { row: '', group: '' };
  }
  let group = '';
  for (let i = at - 1; i >= 0; i--) { if (rows[i].level < rows[at].level) { group = rows[i].text; break; } }
  return { row: rows[at].text, group };
`;

async function readRow(): Promise<{ row: string; group: string } | null> {
  return (await VSBrowser.instance.driver.executeScript(READ_ROW, BEAD)) as { row: string; group: string } | null;
}

suite('Verify leads (bw-xncg.6): hand off a conflicting bead and watch the Active Beads row', function () {
  this.timeout(420_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(90_000);
    assert.ok(BEAD, 'BW_VERIFY_LEADS_BEAD must be set by run-verify-leads-demo.js');
    fs.mkdirSync(SHOTS, { recursive: true });
    fs.mkdirSync(FRAMES, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
    workbench = new Workbench();
  });

  test('the row reads Verifying, Working (fixing a conflict with main), Verifying, Ready to merge, never Needs you', async function () {
    const driver = VSBrowser.instance.driver;
    const control = await new ActivityBar().getViewControl('Beadweaver');
    const sideBar = (await control?.openView()) as SideBarView;
    await sleep(SETTLE);
    const section = (await sideBar.getContent().getSection('Active Beads')) as DefaultTreeSection;
    await section.expand();
    await sleep(SETTLE);

    await workbench.executeCommand('Beadweaver: Start Next Eligible Bead');
    await sleep(SETTLE);
    try {
      await new ModalDialog().pushButton('Continue'); // bw-cgns's once-per-installation policy disclosure
    } catch {
      // not shown
    }

    const started = Date.now();
    startPolling(BEAD);
    const samples: Sample[] = [];
    let frame = 0;
    let shot = 0;
    let handoffAt: number | undefined;
    let mainMoved = false;
    let last: Phase | undefined;
    let lastDiag = 0;
    let lastRow = '';
    const deadline = started + 380_000;

    while (Date.now() < deadline) {
      // The row first: the store calls below are slow on a busy machine, and a sample must be stamped when it was read.
      const r = await readRow();
      const seenAt = Date.now();
      const now = seenAt;
      if (samples.length === 0 && now - started > 90_000) break; // nothing ever showed: fail with the diagnostics above
      // Main moves under the bead while its session is still working: the same file, different lines of intent.
      // Only once the bead's worktree exists on disk: a branch cut after this commit would simply contain it, no conflict.
      const wt = mainMoved ? undefined : showThrottled(BEAD).metadata.git_worktree_path;
      if (!mainMoved && wt && fs.existsSync(wt) && fs.existsSync(path.join(wt, SHARED_FILE))) {
        fs.writeFileSync(path.join(DEMO, SHARED_FILE), `# ${SHARED_FILE}\n# changed on main by someone else\ndef feature():\n    return "main"\n`);
        git('add', SHARED_FILE);
        git('commit', '-q', '-m', 'main moves: a conflicting change to the same file');
        // Verify and the merge queue rebase onto the integration ref (bw-mjzh.2: refs/beadweaver/main, seeded from main
        // once and moved only by a land or the origin catch-up), not onto the branch `main`. Someone else's land moves it.
        git('update-ref', 'refs/beadweaver/main', git('rev-parse', 'main').trim());
        mainMoved = true;
        console.log(`  +${((Date.now() - started) / 1000).toFixed(1)}s  main moved under ${BEAD}: ${git('log', '--oneline', '-3', 'main').trim().replace(/\n/g, ' | ')}`);
      }
      if (handoffAt === undefined) {
        const h = showThrottled(BEAD).metadata.handoff_at;
        if (h) {
          handoffAt = Date.parse(h);
          console.log(`  +${((Date.now() - started) / 1000).toFixed(1)}s  handoff_at recorded: ${h} (${((Date.now() - handoffAt) / 1000).toFixed(1)}s ago)`);
        }
      }
      if ((!r || !r.row) && frame === 0 && now - lastDiag >= 10_000) {
        lastDiag = now;
        const all = await driver.executeScript(
          `return [...document.querySelectorAll('.pane-header')].map((h) => h.textContent).join(' | ') + ' || rows: ' + [...document.querySelectorAll('.monaco-list-row')].map((r) => (r.textContent || '').trim()).join(' | ')`,
        );
        const b = show(BEAD);
        console.log(`  +${Math.floor((now - started) / 1000)}s no row yet; pane=${r === null ? 'missing' : 'found'}; labels=${b.labels.join(',')}; branch=${b.metadata.git_branch ?? ''}; dom: ${String(all).slice(0, 600)}`);
      }
      if (r && r.row) {
        const phase = classify(r.group, r.row);
        samples.push({ at: seenAt, phase, group: r.group, row: r.row });
        const png = Buffer.from(await driver.takeScreenshot(), 'base64');
        fs.writeFileSync(path.join(FRAMES, `${String(++frame).padStart(5, '0')}.png`), png);
        if (r.row !== lastRow) {
          lastRow = r.row;
          if (phase === last) console.log(`  +${((now - started) / 1000).toFixed(1)}s  (same phase) ${r.row}   [${r.group}]`);
        }
        if (phase !== last) {
          const secs = ((now - started) / 1000).toFixed(1).padStart(5, '0');
          fs.writeFileSync(path.join(SHOTS, `${String(++shot).padStart(2, '0')}-${phase}-t${secs}s.png`), png);
          console.log(`  +${secs}s  ${phase.padEnd(9)} ${r.row}   [${r.group}]`);
          if (phase === 'working' && last === 'verifying') {
            const m = showThrottled(BEAD).metadata;
            console.log(`  (store at the send-back) ${JSON.stringify(Object.fromEntries(Object.entries(m).filter(([k]) => /fix|retry|dispatch_|failure|verify/.test(k)).map(([k, v]) => [k, String(v).slice(0, 80)])))}`);
          }
          last = phase;
        }
        if (phase === 'ready') break;
      }
      await sleep(300);
    }

    polling = false;
    try {
      console.log(`  git graph at the end:\n${git('log', '--all', '--oneline', '--graph', '-8')}`);
      console.log(`  ${BEAD}'s ${SHARED_FILE}: ${JSON.stringify(git('show', `bead/${BEAD}:${SHARED_FILE}`))}`);
    } catch (err) {
      console.log(`  (git diagnostics failed: ${(err as Error).message})`);
    }

    // The story, as the row told it: consecutive repeats collapsed.
    const seq: Phase[] = [];
    for (const s of samples) if (seq[seq.length - 1] !== s.phase) seq.push(s.phase);
    const firstVerifying = samples.find((s) => s.phase === 'verifying');
    const timeline = {
      bead: BEAD,
      handoffAt: handoffAt !== undefined ? new Date(handoffAt).toISOString() : null,
      verifyingAfterHandoffMs: firstVerifying && handoffAt !== undefined ? firstVerifying.at - handoffAt : null,
      sequence: seq,
      transitions: samples.filter((s, i) => i === 0 || samples[i - 1].phase !== s.phase).map((s) => ({ afterStartMs: s.at - started, phase: s.phase, group: s.group, row: s.row })),
    };
    fs.writeFileSync(path.join(OUT_DIR, 'timeline.json'), JSON.stringify(timeline, null, 2));

    if (samples.length === 0) fs.writeFileSync(path.join(OUT_DIR, 'no-row.png'), Buffer.from(await driver.takeScreenshot(), 'base64'));
    assert.ok(samples.length > 0, `${BEAD} never showed a row in Active Beads`);
    assert.ok(!seq.includes('needs-you'), `the bead showed under Needs you: ${JSON.stringify(timeline.transitions)}`);
    assert.ok(handoffAt !== undefined, 'no handoff_at was ever recorded: the session never handed off');
    assert.ok(firstVerifying, `the row never read Verifying; saw ${seq.join(' > ')}`);
    assert.ok(
      firstVerifying.at - handoffAt <= WITHIN_MS,
      `the row read Verifying ${firstVerifying.at - handoffAt} ms after the handoff (limit ${WITHIN_MS} ms)`,
    );
    // After the handoff, the order the story must go in (the bead's first Working, before the handoff, is not part of it).
    // The plain "In session" row between the send-back and the "fixing: conflict with main" words (the words need the
    // queue's send-to-session step to have ended, see fixingOf) is the session starting; it is in the timeline, not the story.
    const afterHandoff = seq.slice(seq.indexOf('verifying')).filter((p) => p !== 'working');
    assert.deepStrictEqual(afterHandoff, ['verifying', 'fixing', 'verifying', 'ready'], `unexpected sequence after the handoff: ${seq.join(' > ')}`);
  });
});
