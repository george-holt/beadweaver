/**
 * The in-host side of the review window (bw-uhav, scripts/ui-review/window.js). A "test" that never resolves: it
 * serves JSON-line requests on the named pipe BW_UI_REVIEW_PIPE and ends when the connection closes, which lets
 * runTests() return and VS Code exit.
 *
 *   -> {"id":1,"cmd":"executeCommand","args":{"command":"beadweaver.showGates","args":[]}}
 *   <- {"id":1,"ok":true,"result":...}   |   {"id":1,"ok":false,"error":"..."}
 *
 * cmd: ping | executeCommand {command,args?} | setTheme {name} (a VS Code colour theme name).
 */

import * as net from 'net';
import * as vscode from 'vscode';

const PIPE = process.env.BW_UI_REVIEW_PIPE ?? '';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Handler = (args: any) => Promise<unknown>;

const handlers: Record<string, Handler> = {
  ping: async () => 'pong',
  executeCommand: async (a: { command: string; args?: unknown[] }) => {
    const r = await vscode.commands.executeCommand(a.command, ...(a.args ?? []));
    // Only JSON-safe results go back over the pipe (most commands return undefined or a webview panel).
    try {
      return JSON.parse(JSON.stringify(r ?? null));
    } catch {
      return null;
    }
  },
  setTheme: async (a: { name: string }) => {
    await vscode.workspace.getConfiguration('workbench').update('colorTheme', a.name, vscode.ConfigurationTarget.Global);
    // The theme applies asynchronously to the workbench and then to each webview.
    await sleep(1500);
    return vscode.workspace.getConfiguration('workbench').get('colorTheme');
  },
};

export async function serve(pipe: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const server = net.createServer((sock) => {
      let buf = '';
      sock.setEncoding('utf8');
      sock.on('data', (chunk: string) => {
        buf += chunk;
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (line.trim()) {
            void reply(sock, line);
          }
        }
      });
      sock.on('error', () => undefined);
      sock.on('close', () => {
        server.close();
        resolve();
      });
    });
    server.on('error', reject);
    server.listen(pipe);
  });
}

async function reply(sock: net.Socket, line: string): Promise<void> {
  let id: number | undefined;
  try {
    const req = JSON.parse(line) as { id: number; cmd: string; args?: unknown };
    id = req.id;
    const h = handlers[req.cmd];
    if (!h) {
      throw new Error(`unknown command ${req.cmd}`);
    }
    const result = await h(req.args ?? {});
    sock.write(JSON.stringify({ id, ok: true, result }) + '\n');
  } catch (e) {
    sock.write(JSON.stringify({ id, ok: false, error: e instanceof Error ? e.message : String(e) }) + '\n');
  }
}

suite('bw-uhav: review window agent', function () {
  test('serves the pipe until the driver closes it', async function () {
    this.timeout(0);
    if (!PIPE) {
      throw new Error('BW_UI_REVIEW_PIPE is not set: this runs only under scripts/ui-review/window.js');
    }
    await serve(PIPE);
  });
});
