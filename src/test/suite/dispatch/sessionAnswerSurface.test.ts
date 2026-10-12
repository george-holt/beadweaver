import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

// Dispatched-session answers go only through AskFormPanel/askPrompt.ts's answersFrom (bw-kahf +
// bw-wubr), never VS Code's showQuickPick/showInputBox (bw-tvqe.10).
suite('dispatched-session answers use the editor-tab form, never showQuickPick/showInputBox', () => {
  test('launcher.ts and actions.ts call neither showQuickPick nor showInputBox', () => {
    for (const name of ['launcher.ts', 'actions.ts']) {
      const text = fs.readFileSync(path.join(ROOT, 'src', 'dispatch', name), 'utf8');
      assert.ok(!/\bshowQuickPick\b/.test(text), `${name} calls showQuickPick`);
      assert.ok(!/\bshowInputBox\b/.test(text), `${name} calls showInputBox`);
    }
  });
});
