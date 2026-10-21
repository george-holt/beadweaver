import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { DispatchItem } from '../../../dispatch/model/dispatch';
import type { ResolveStore } from '../../../views/beadMentions';
import { beadVerbsUri, registerSessionOutputLinks, SessionOutputLinks } from '../../../views/sessionOutputLinks';
import { SessionOutputViews } from '../../../views/sessionOutputView';

const row = (text: string) => JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n';

const STORE: ResolveStore = {
  model: {
    items: [{ id: 'bw-kdnq', title: 'Open', state: 'ready' } as DispatchItem],
    epics: [{ id: 'bw-epic', title: 'An epic', capstone: '', priority: 2, order: 1, done: 0, open: 1, inFlight: 0, eligible: 1 }],
    closedItems: [{ id: 'bw-kdnq.1', title: 'Done', issueType: 'task', blocks: [] }],
  },
};

const TEXT = 'Blocked by bw-kdnq; see bw-zzzz, bw-epic and bw-kdnq.1.';

/** Each link as `[covered text, target]`, in document order. */
const shape = (doc: vscode.TextDocument, links: vscode.DocumentLink[]) =>
  [...links].sort((a, b) => doc.offsetAt(a.range.start) - doc.offsetAt(b.range.start)).map((l) => [doc.getText(l.range), l.target?.toString()]);

suite('sessionOutputLinks (bw-suxd.4: bead ids in a session output document are links)', () => {
  test('beadVerbsUri is a command: URI for beadweaver.beadVerbs carrying [id]', () => {
    const uri = beadVerbsUri('bw-kdnq.1');
    assert.strictEqual(uri.scheme, 'command');
    assert.strictEqual(uri.path, 'beadweaver.beadVerbs');
    assert.deepStrictEqual(JSON.parse(uri.query), ['bw-kdnq.1']);
  });

  test('an output document gets a link on each known id only, over exactly the id, to Act on Bead…', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-output-links-'));
    const file = path.join(dir, 'session.jsonl');
    fs.writeFileSync(file, row(TEXT));
    const views = new SessionOutputViews();
    const registration = registerSessionOutputLinks(STORE);
    try {
      await views.open('bw-kdnq', file);
      const doc = vscode.window.visibleTextEditors.map((e) => e.document).find((d) => d.uri.scheme === 'beadweaver-output');
      assert.ok(doc, 'an output document is open');
      assert.ok(doc.getText().includes(TEXT), doc.getText());
      const links = await vscode.commands.executeCommand<vscode.DocumentLink[]>('vscode.executeLinkProvider', doc.uri);
      assert.deepStrictEqual(shape(doc, links), [
        ['bw-kdnq', beadVerbsUri('bw-kdnq').toString()],
        ['bw-epic', beadVerbsUri('bw-epic').toString()],
        ['bw-kdnq.1', beadVerbsUri('bw-kdnq.1').toString()],
      ]);
      const offset = doc.getText().indexOf(TEXT);
      const first = [...links].sort((a, b) => doc.offsetAt(a.range.start) - doc.offsetAt(b.range.start))[0];
      assert.strictEqual(doc.offsetAt(first.range.start), offset + 'Blocked by '.length);
      assert.strictEqual(doc.offsetAt(first.range.end), offset + 'Blocked by bw-kdnq'.length);
    } finally {
      registration.dispose();
      views.dispose();
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a document of another scheme gets none', async () => {
    const registration = registerSessionOutputLinks(STORE);
    try {
      const doc = await vscode.workspace.openTextDocument({ content: TEXT });
      assert.notStrictEqual(doc.uri.scheme, 'beadweaver-output');
      const links = await vscode.commands.executeCommand<vscode.DocumentLink[]>('vscode.executeLinkProvider', doc.uri);
      assert.deepStrictEqual(links.map((l) => l.target?.toString()).filter((t) => t?.startsWith('command:beadweaver')), []);
      assert.deepStrictEqual(new SessionOutputLinks(STORE).provideDocumentLinks(doc), [], 'the provider itself refuses another scheme');
    } finally {
      registration.dispose();
    }
  });
});
