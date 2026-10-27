import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { pathActions } from '../../../views/evidencePathHtml';
import { EvidencePathDeps, handleEvidencePathMessage, resolveEvidencePath } from '../../../views/evidencePaths';

/** A bead worktree with one file, one folder and a file outside it. */
function fixture(): { tmp: string; worktree: string } {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fwnf-'));
  const worktree = path.join(tmp, 'wt');
  fs.mkdirSync(path.join(worktree, 'docs', 'demos', 'bw-x', 'screenshots'), { recursive: true });
  fs.writeFileSync(path.join(worktree, 'docs', 'demos', 'bw-x', 'screenshots', '01.png'), 'png');
  fs.writeFileSync(path.join(tmp, 'outside.txt'), 'outside');
  return { tmp, worktree };
}

function recorder(): EvidencePathDeps & { reports: string[]; revealed: string[]; copied: string[] } {
  const reports: string[] = [];
  const revealed: string[] = [];
  const copied: string[] = [];
  return {
    reports,
    revealed,
    copied,
    report: (m) => reports.push(m),
    revealInOS: async (uri) => {
      revealed.push(uri.fsPath);
    },
    copyText: async (text) => {
      copied.push(text);
    },
  };
}

suite('evidence paths (bw-fwnf)', () => {
  test('resolveEvidencePath: a worktree-relative file or folder resolves to its absolute path; missing, escaping and absolute paths do not', () => {
    const { tmp, worktree } = fixture();
    try {
      assert.deepStrictEqual(resolveEvidencePath(worktree, 'docs/demos/bw-x/screenshots/01.png'), {
        full: path.join(worktree, 'docs', 'demos', 'bw-x', 'screenshots', '01.png'),
        kind: 'file',
      });
      assert.deepStrictEqual(resolveEvidencePath(worktree, 'docs/demos/bw-x/'), { full: path.join(worktree, 'docs', 'demos', 'bw-x'), kind: 'folder' });
      assert.ok(path.isAbsolute(resolveEvidencePath(worktree, 'docs\\demos\\bw-x')!.full), 'backslashed paths resolve too, to an absolute path');
      for (const bad of ['docs/demos/bw-x/missing.png', '../outside.txt', path.join(tmp, 'outside.txt'), 'C:outside.txt', '', '.']) {
        assert.strictEqual(resolveEvidencePath(worktree, bad), undefined, `refused: ${JSON.stringify(bad)}`);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('revealPath reveals a file and a folder in the OS file manager; copyPath copies the absolute path and says so', async () => {
    const { tmp, worktree } = fixture();
    try {
      const deps = recorder();
      await handleEvidencePathMessage({ type: 'revealPath', path: 'docs/demos/bw-x/screenshots/01.png' }, worktree, deps);
      await handleEvidencePathMessage({ type: 'revealPath', path: 'docs/demos/bw-x' }, worktree, deps);
      const fsPath = (...p: string[]) => vscode.Uri.file(path.join(...p)).fsPath; // Uri lower-cases the drive letter
      assert.deepStrictEqual(deps.revealed, [fsPath(worktree, 'docs', 'demos', 'bw-x', 'screenshots', '01.png'), fsPath(worktree, 'docs', 'demos', 'bw-x')]);

      await handleEvidencePathMessage({ type: 'copyPath', path: 'docs/demos/bw-x/screenshots/01.png' }, worktree, deps);
      const abs = path.join(worktree, 'docs', 'demos', 'bw-x', 'screenshots', '01.png');
      assert.deepStrictEqual(deps.copied, [abs], 'the copied path is absolute, under the bead worktree');
      assert.ok(path.isAbsolute(deps.copied[0]));
      assert.deepStrictEqual(deps.reports, [`Copied ${abs}`], 'a copy is confirmed; a reveal needs no message');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('a missing, escaping or rootless path is reported, never revealed or copied', async () => {
    const { tmp, worktree } = fixture();
    try {
      const deps = recorder();
      await handleEvidencePathMessage({ type: 'revealPath', path: 'docs/demos/bw-x/gone.png' }, worktree, deps);
      await handleEvidencePathMessage({ type: 'copyPath', path: 'docs/demos/bw-x/gone/' }, worktree, deps);
      await handleEvidencePathMessage({ type: 'revealPath', path: '../outside.txt' }, worktree, deps);
      await handleEvidencePathMessage({ type: 'copyPath', path: 42 }, worktree, deps);
      await handleEvidencePathMessage({ type: 'revealPath', path: 'docs/demos/bw-x' }, undefined, deps);
      assert.deepStrictEqual(deps.revealed, []);
      assert.deepStrictEqual(deps.copied, []);
      assert.strictEqual(deps.reports.length, 5, deps.reports.join('\n'));
      assert.ok(deps.reports[0].startsWith('Not revealed: docs/demos/bw-x/gone.png is not a file or folder inside '), deps.reports[0]);
      assert.ok(deps.reports[0].includes('moved or deleted'), 'says why it may be missing');
      assert.ok(deps.reports[1].startsWith('Not copied: docs/demos/bw-x/gone/'), deps.reports[1]);
      assert.ok(deps.reports[3].startsWith('Not copied: (no path)'), deps.reports[3]);
      assert.ok(deps.reports[4].includes("the bead's worktree"), 'with no root, the message names where it looked');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('pathActions renders both buttons with the path escaped into their data attribute', () => {
    const html = pathActions('docs/"x"<y>.png');
    assert.ok(html.includes('data-act="reveal"') && html.includes('Reveal in File Explorer'), html);
    assert.ok(html.includes('data-act="copy"') && html.includes('Copy full path'), html);
    assert.strictEqual((html.match(/data-path="docs\/&quot;x&quot;&lt;y&gt;\.png"/g) ?? []).length, 2, html);
  });
});
