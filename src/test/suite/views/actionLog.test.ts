import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { logVerb, loggedCommand, logWebviewMessage, setActiveVerbLog } from '../../../views/verbLog';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

function sink(on = true) {
  const lines: string[] = [];
  let enabled = on;
  const log = { enabled: () => enabled, write: (l: string) => void lines.push(l) };
  setActiveVerbLog(log);
  return { lines, log, set: (v: boolean) => (enabled = v) };
}

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? (e.name === 'test' ? [] : sources(p)) : p.endsWith('.ts') ? [p] : [];
  });
}

suite('action log (bw-bscm)', () => {
  teardown(() => setActiveVerbLog(undefined));

  test('AC1: a command writes a start line and a completion line with duration; failed and threw are told apart', async () => {
    const s = sink();
    await loggedCommand('beadweaver.a', async () => ({ ok: true }))();
    await loggedCommand('beadweaver.b', async () => ({ ok: false }))();
    await assert.rejects(loggedCommand('beadweaver.c', async () => Promise.reject(new Error('x')))());
    assert.throws(() => loggedCommand('beadweaver.d', () => { throw new Error('y'); })());
    const text = s.lines.join('\n');
    const id = /#(\d+) beadweaver\.a start arg=none/.exec(text)?.[1];
    assert.ok(id, text);
    assert.match(text, new RegExp(`#${id} beadweaver\\.a ok \\d+ms`));
    assert.match(text, /beadweaver\.b failed \d+ms/);
    assert.match(text, /beadweaver\.c threw \d+ms/);
    assert.match(text, /beadweaver\.d threw \d+ms/);
  });

  test('AC1 parity: no vscode.commands.registerCommand outside verbLog.ts', () => {
    const offenders = sources(path.join(ROOT, 'src'))
      .filter((f) => !f.endsWith(path.join('views', 'verbLog.ts')))
      .filter((f) => /vscode\.commands\.registerCommand\(/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(ROOT, f));
    assert.deepStrictEqual(offenders, []);
  });

  test('AC2: a webview message logs the panel, type and bead id', () => {
    const s = sink();
    logWebviewMessage('decision', { type: 'showSession', id: 'bw-abcd' });
    assert.deepStrictEqual(s.lines, ['[verb] webview decision type=showSession bead=bw-abcd']);
  });

  test('AC2 parity: every file in src/views with onDidReceiveMessage calls logWebviewMessage', () => {
    const offenders = sources(path.join(ROOT, 'src', 'views'))
      .filter((f) => {
        const src = fs.readFileSync(f, 'utf8');
        return /onDidReceiveMessage\(/.test(src) && !/logWebviewMessage\(/.test(src);
      })
      .map((f) => path.relative(ROOT, f));
    assert.deepStrictEqual(offenders, []);
    const panels = sources(path.join(ROOT, 'src', 'views')).filter((f) => /onDidReceiveMessage\(/.test(fs.readFileSync(f, 'utf8')));
    assert.strictEqual(panels.length, 11); // 11: the Views strip (bw-ztnw) is gone (bw-zatx); its buttons post through the Dispatch strip
  });

  test('AC3: free text in an argument or a message payload never reaches the log', async () => {
    const s = sink();
    const secret = 'Secret title with spaces & description';
    await loggedCommand('beadweaver.x', async (..._a: unknown[]) => undefined)({ id: 'bw-1', title: secret, description: secret }, secret);
    logWebviewMessage('bead', { type: 'save', id: 'bw-1', title: secret, note: secret, reason: secret });
    logWebviewMessage('bead', { type: secret, id: secret });
    assert.ok(s.lines.length >= 4);
    assert.ok(!s.lines.join('\n').includes('Secret'), s.lines.join('\n'));
  });

  test('AC4: off, nothing is written and no message is formatted', async () => {
    const s = sink(false);
    let formatted = false;
    logVerb(s.log, () => ((formatted = true), 'x'));
    let ran = false;
    await loggedCommand('beadweaver.x', async (_a?: unknown) => (ran = true))({ get id(): string { formatted = true; return 'bw-1'; } });
    logWebviewMessage('bead', { get type(): string { formatted = true; return 't'; } });
    assert.strictEqual(ran, true);
    assert.strictEqual(formatted, false);
    assert.deepStrictEqual(s.lines, []);
  });

  test('AC5: a pick line written while a command runs carries the command invocation id', async () => {
    const s = sink();
    await loggedCommand('beadweaver.showSession', async () => {
      await Promise.resolve();
      logVerb(s.log, () => 'beadweaver.showSession pick=bead exit=picker-shown');
    })();
    logVerb(s.log, () => 'outside');
    const id = /#(\d+) beadweaver\.showSession start/.exec(s.lines[0])?.[1];
    assert.ok(id, s.lines[0]);
    assert.ok(s.lines[1].startsWith(`[verb] #${id} beadweaver.showSession pick=`), s.lines[1]);
    assert.match(s.lines[3], /^\[verb\] outside$/);
  });

  test('AC6: the design page documents the action log', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs', 'design', 'dispatch-views.md'), 'utf8');
    assert.match(doc, /action log \(bw-bscm\)/);
    assert.match(doc, /Never logged/);
    assert.match(doc, /beadweaver\.log\.verbs/);
  });
});
