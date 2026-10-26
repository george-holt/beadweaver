'use strict';

/*
 * bw-vkbn run 6: a session that STARTS in the Claude tab, then moves to a terminal and back.
 * The tab's prompt argument sends nothing (run 5), so the human types the first line in the tab:
 *   "Reply with exactly the word: pineapple"
 *
 *   G0 open a new conversation in the Claude tab; learn its session id from the status file
 *   G0.wait  poll until that session's transcript has an assistant reply (the human typed)
 *   G1 close the tab; process gone?
 *   T1 hidden terminal `claude --resume <id>`, wait idle; short recall (typed input lands when short)
 *   T2 hide, show, short recall
 *   T3 /exit
 *   G2 reopen the tab by id: attached to our id? (title, status file)
 *
 * Selected by {"mode":"gui"} in the config file.
 */

const vscode = require('vscode');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const CONFIG_PATH = path.join(os.tmpdir(), 'bw-spike-session-hosts.json');
let config = {};
try {
  config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
} catch {
  /* unconfigured */
}
const LOG = config.log || path.join(os.tmpdir(), 'bw-spike-session-hosts.log');
const CWD = config.cwd;
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const WORD = 'pineapple';
const OPEN_CMD = 'claude-vscode.editor.open';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
let qn = 0;
const log = (step, data) => fs.appendFileSync(LOG, JSON.stringify({ at: now(), step, ...data }) + '\n');

function transcript(file) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    try {
      out.push(JSON.parse(l));
    } catch {
      /* partial */
    }
  }
  return out;
}
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join(' ') : '');
const assistantTexts = (s) => transcript(s.transcript).filter((o) => o.type === 'assistant' && o.message && textOf(o.message.content).trim()).map((o) => textOf(o.message.content).trim());
const userTexts = (s) => transcript(s.transcript).filter((o) => o.type === 'user' && o.message && textOf(o.message.content).trim()).map((o) => textOf(o.message.content).trim());
const slugDir = (cwd) => path.join(CLAUDE_DIR, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
const norm = (p) => String(p || '').replace(/\//g, '\\').toLowerCase();
function pidAlive(pid) {
  try {
    return execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 15000 }).includes(String(pid));
  } catch {
    return false;
  }
}
function sessionFiles() {
  const dir = path.join(CLAUDE_DIR, 'sessions');
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const out = [];
  for (const n of names) {
    try {
      out.push(JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')));
    } catch {
      /* partial */
    }
  }
  return out;
}
const brief = (f) => (f ? { pid: f.pid, sessionId: f.sessionId, status: f.status, entrypoint: f.entrypoint } : undefined);
const fileFor = (id) => sessionFiles().filter((f) => f.sessionId === id && pidAlive(f.pid)).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))[0];
const filesFor = (cwd, ep) => sessionFiles().filter((f) => norm(f.cwd) === norm(cwd) && (!ep || f.entrypoint === ep) && pidAlive(f.pid)).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
async function waitFor(pred, timeoutMs, every = 1000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = pred();
    if (v) return v;
    await sleep(every);
  }
  return undefined;
}
const waitIdle = (find, ms) => waitFor(() => {
  const x = find();
  return x && x.status === 'idle' ? x : undefined;
}, ms);
const waitReply = (s, before, ms) => waitFor(() => {
  const a = assistantTexts(s);
  return a.length > before ? a[a.length - 1] : undefined;
}, ms);
const shortQ = () => `Q${++qn}: which word? One word only.`;
function stripEnv() {
  const env = {};
  for (const k of Object.keys(process.env)) if (/^CLAUDE/i.test(k) || k === 'ELECTRON_RUN_AS_NODE') env[k] = null;
  return env;
}
const claudeTabs = () => {
  const tabs = [];
  for (const g of vscode.window.tabGroups.all) for (const t of g.tabs) if (t.input instanceof vscode.TabInputWebview && /claude/i.test(t.input.viewType)) tabs.push(t);
  return tabs;
};
async function recall(s, terminal, label) {
  const ready = await waitIdle(() => fileFor(s.id), 60000);
  const before = assistantTexts(s).length;
  terminal.sendText(shortQ());
  const busy = await waitFor(() => {
    const f = fileFor(s.id);
    return f && f.status !== 'idle' ? f.status : undefined;
  }, 15000, 300);
  const reply = busy ? await waitReply(s, before, 90000) : undefined;
  log(label, { host: 'terminal', idleBefore: Boolean(ready), statusAfter: busy || 'stayed idle', reply: reply ?? 'none', memoryIntact: reply ? reply.toLowerCase().includes(WORD) : false });
}

async function run() {
  log('start', { mode: 'gui', cwd: CWD, vscode: vscode.version });
  const tabBefore = filesFor(CWD, 'claude-vscode').map((f) => f.pid);
  await vscode.commands.executeCommand(OPEN_CMD);
  const attached = await waitFor(() => filesFor(CWD, 'claude-vscode').find((f) => !tabBefore.includes(f.pid)), 45000);
  if (!attached) throw new Error('G0: the tab started no new claude process');
  const s = { id: attached.sessionId, transcript: path.join(slugDir(CWD), `${attached.sessionId}.jsonl`) };
  log('G0.open', { session: s.id, tabs: claudeTabs().map((t) => t.label), statusFile: brief(attached) });
  void vscode.window.showInformationMessage(`bw-vkbn probe: in the Claude tab named "Claude Code" (the empty one), type exactly:   Reply with exactly the word: ${WORD}   then press Enter. Waiting up to 10 minutes.`, { modal: true });
  // The tab may assign the real session id on the first message: accept any transcript that appears in this
  // folder after the start and gains an assistant reply, and adopt its id.
  const known = new Set(fs.existsSync(slugDir(CWD)) ? fs.readdirSync(slugDir(CWD)).filter((n) => n.endsWith('.jsonl')) : []);
  const taught = await waitFor(() => {
    const candidates = [s.transcript, ...(fs.existsSync(slugDir(CWD)) ? fs.readdirSync(slugDir(CWD)).filter((n) => n.endsWith('.jsonl') && !known.has(n)).map((n) => path.join(slugDir(CWD), n)) : [])];
    for (const file of candidates) {
      const a = assistantTexts({ transcript: file });
      if (a.length > 0) {
        if (file !== s.transcript) {
          s.id = path.basename(file, '.jsonl');
          s.transcript = file;
        }
        return a[a.length - 1];
      }
    }
    return undefined;
  }, 10 * 60000, 2000);
  log('G0.wait', { session: s.id, humanTyped: userTexts(s).slice(0, 1), reply: taught ?? 'no reply within 10 min', transcriptExists: fs.existsSync(s.transcript) });
  if (!taught) throw new Error('G0: nothing was typed in the tab');
  for (const tab of claudeTabs()) await vscode.window.tabGroups.close(tab, true);
  const gone = await waitFor(() => (fileFor(s.id) ? undefined : true), 30000);
  log('G1.closed', { processGoneWithin30s: Boolean(gone) });

  const t = vscode.window.createTerminal({ name: `spike ${s.id.slice(0, 8)}`, cwd: CWD, hideFromUser: true, env: stripEnv() });
  t.sendText(`claude --resume ${s.id}`);
  const idle = await waitIdle(() => fileFor(s.id), 90000);
  log('T1.resumed', { host: 'terminal', idle: Boolean(idle), statusFile: brief(idle), hidden: true });
  await sleep(2000);
  await recall(s, t, 'T1.recall');
  t.hide();
  await sleep(1500);
  log('T2.hidden', { stillInWindowTerminals: vscode.window.terminals.includes(t), statusFile: brief(fileFor(s.id)) });
  t.show();
  await sleep(1500);
  await recall(s, t, 'T2.recall');
  await waitIdle(() => fileFor(s.id), 20000);
  t.sendText('/exit');
  const exited = await waitFor(() => (fileFor(s.id) ? undefined : true), 20000);
  if (!exited) t.dispose();
  await sleep(1500);
  log('T3.exit', { exitedOnSlashExit: Boolean(exited), disposedInstead: !exited });

  const tabBefore2 = filesFor(CWD, 'claude-vscode').map((f) => f.pid);
  await vscode.commands.executeCommand(OPEN_CMD, s.id);
  const re = await waitFor(() => filesFor(CWD, 'claude-vscode').find((f) => !tabBefore2.includes(f.pid)), 45000);
  await sleep(4000);
  log('G2.reopen', { attachedToOurId: re ? re.sessionId === s.id : 'no tab process', tabs: claudeTabs().map((t) => t.label), statusFile: brief(re) });
  vscode.window.showInformationMessage('bw-vkbn: done. You may close this window.');
  log('done', { session: s.id, users: userTexts(s).length, assistants: assistantTexts(s).length });
}

module.exports = { run };
