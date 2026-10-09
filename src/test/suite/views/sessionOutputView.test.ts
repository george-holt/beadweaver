import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { SessionOutputViews } from '../../../views/sessionOutputView';
import { settledAt } from '../waitFor';

const row = (type: string, content: object[]) => JSON.stringify({ type, timestamp: new Date().toISOString(), message: { role: type, content } }) + '\n';

suite('SessionOutputViews (bw-eekp AC4: the view follows a running session)', () => {
  test('opens read-only, shows the transcript, and picks up lines appended while the "session" runs, starting no terminal', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-output-'));
    const file = path.join(dir, 'session.jsonl');
    fs.writeFileSync(file, row('assistant', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }]));
    const views = new SessionOutputViews();
    const terminalsBefore = vscode.window.terminals.length;
    try {
      await views.open('bw-zzzz', file);
      const doc = vscode.window.visibleTextEditors.map((e) => e.document).find((d) => d.uri.scheme === 'beadweaver-output');
      assert.ok(doc, 'an output document is open');
      assert.match(doc.getText(), /Bash {2}npm test {2}→ waiting on Bash/);
      assert.ok(doc.isUntitled === false && doc.uri.scheme === 'beadweaver-output', 'a virtual document: nothing to type into or save');

      fs.appendFileSync(file, row('user', [{ type: 'tool_result', tool_use_id: 't1', content: '12 passing' }]) + row('assistant', [{ type: 'text', text: 'All green.' }]));
      const followed = await settledAt(() => /All green\./.test(doc.getText()), true, 8000);
      assert.ok(followed, doc.getText());
      assert.match(doc.getText(), /npm test {2}→ 12 passing/);
      assert.strictEqual(vscode.window.terminals.length, terminalsBefore, 'no terminal was opened');
    } finally {
      views.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
