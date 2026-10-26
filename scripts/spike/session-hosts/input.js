'use strict';

/*
 * bw-vkbn run 5: isolates "typed input is dropped by a RESUMED interactive session" (runs 3 and 4:
 * a fresh `claude` accepts sendText at once; `claude --resume <id>` reads idle and ignores it).
 * Also checks what the Claude tab does with the `prompt` argument of claude-vscode.editor.open.
 *
 * Same config file and log as extension.js; selected by {"mode":"input"} in the config.
 *
 *   T0 fresh `claude`, teach the word, /exit                 (control: input works)
 *   R  `claude --resume <id>` hidden, wait idle
 *   A  long question, one sendText(text)                      (what runs 3-4 did)
 *   B  long question, sendText(text, false) then sendText('', true) 800 ms later (separate Enter)
 *   C  short question, one sendText(text)
 *   D  `claude --resume <id> "<question>"` (prompt as the command-line argument)
 *   G  tab open(id, prompt): does a user turn appear? then the vscode:// route with &prompt=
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
const REPLY_MS = 90000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
let qn = 0;
const log = (step, data) => {
  const line = JSON.stringify({ at: now(), step, ...data });
  fs.appendFileSync(LOG, line + '\n');
};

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
const longQ = () => `Question ${++qn}: which single word did I ask you to reply with at the very start of this conversation? Answer with that one word only, nothing else.`;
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

/** One typing attempt: how the text is sent, whether the status leaves idle, whether a user turn and a reply appear. */
async function attempt(s, terminal, label, how) {
  const ready = await waitIdle(() => fileFor(s.id), 60000);
  const before = assistantTexts(s).length;
  const usersBefore = userTexts(s).length;
  const q = how === 'short' ? shortQ() : longQ();
  if (how === 'separate-enter') {
    terminal.sendText(q, false);
    await sleep(800);
    terminal.sendText('', true);
  } else {
    terminal.sendText(q);
  }
  const busy = await waitFor(() => {
    const f = fileFor(s.id);
    return f && f.status !== 'idle' ? f.status : undefined;
  }, 15000, 300);
  const reply = busy ? await waitReply(s, before, REPLY_MS) : undefined;
  log(label, { how, idleBefore: Boolean(ready), statusAfter: busy || 'stayed idle', userTurnsAdded: userTexts(s).length - usersBefore, reply: reply ?? 'none', memoryIntact: reply ? reply.toLowerCase().includes(WORD) : false });
  return Boolean(reply);
}
async function openTerminal(s, command, show) {
  const t = vscode.window.createTerminal({ name: `spike ${(s.id || 'new').slice(0, 8)}`, cwd: CWD, hideFromUser: true, env: stripEnv() });
  if (show) t.show();
  t.sendText(command);
  const idle = await waitIdle(() => (s.id ? fileFor(s.id) : filesFor(CWD, 'cli')[0]), 90000);
  await sleep(2000);
  return { t, idle };
}
async function end(s, t, label) {
  await waitIdle(() => fileFor(s.id), 20000);
  t.sendText('/exit', false);
  await sleep(500);
  t.sendText('', true);
  const gone = await waitFor(() => (fileFor(s.id) ? undefined : true), 20000);
  if (!gone) t.dispose();
  await sleep(1500);
  log(label, { exitedOnSlashExit: Boolean(gone), disposedInstead: !gone });
}

async function run() {
  log('start', { mode: 'input', cwd: CWD, vscode: vscode.version });
  const s = { name: 'listed', id: undefined, transcript: undefined };
  const { t: t0, idle } = await openTerminal(s, 'claude', true);
  if (!idle) throw new Error('T0: no idle interactive claude');
  s.id = idle.sessionId;
  s.transcript = path.join(slugDir(CWD), `${s.id}.jsonl`);
  t0.sendText(`Reply with exactly the word: ${WORD}`);
  const taught = await waitReply(s, 0, REPLY_MS);
  log('T0.taught', { session: s.id, reply: taught ?? 'none' });
  // Control 2: a second typed turn into the SAME fresh session, long form.
  await attempt(s, t0, 'T0.secondTurn', 'long');
  await end(s, t0, 'T0.exit');

  const { t: r, idle: ridle } = await openTerminal(s, `claude --resume ${s.id}`, true);
  log('R.resumed', { idle: Boolean(ridle), statusFile: brief(ridle) });
  const a = await attempt(s, r, 'A.long-one-call', 'long');
  const b = await attempt(s, r, 'B.separate-enter', 'separate-enter');
  const c = await attempt(s, r, 'C.short-one-call', 'short');
  log('R.summary', { a, b, c });
  await end(s, r, 'R.exit');

  // D: prompt as the command-line argument of the resume.
  const before = assistantTexts(s).length;
  const q = longQ();
  const { t: d, idle: didle } = await openTerminal(s, `claude --resume ${s.id} "${q}"`, true);
  const dreply = await waitReply(s, before, REPLY_MS);
  log('D.prompt-arg', { idle: Boolean(didle), reply: dreply ?? 'none', memoryIntact: dreply ? dreply.toLowerCase().includes(WORD) : false });
  if (dreply) await attempt(s, d, 'D.thenTyped', 'long');
  await end(s, d, 'D.exit');

  // G: the tab and its prompt argument.
  const usersBefore = userTexts(s).length;
  const tabBefore = filesFor(CWD, 'claude-vscode').map((f) => f.pid);
  await vscode.commands.executeCommand(OPEN_CMD, s.id, longQ());
  const attached = await waitFor(() => filesFor(CWD, 'claude-vscode').find((f) => !tabBefore.includes(f.pid)), 30000);
  await sleep(20000);
  log('G1.open-prompt', { attachedToOurId: attached ? attached.sessionId === s.id : 'no tab process', tabs: claudeTabs().map((t) => t.label), userTurnsAdded: userTexts(s).length - usersBefore, statusFile: brief(fileFor(s.id)) });
  const uri = vscode.Uri.parse(`vscode://anthropic.claude-code/open?session=${s.id}&prompt=${encodeURIComponent(longQ())}`);
  await vscode.env.openExternal(uri);
  await sleep(20000);
  log('G2.uri-prompt', { tabs: claudeTabs().map((t) => t.label), userTurnsAdded: userTexts(s).length - usersBefore, statusFile: brief(fileFor(s.id)) });
  for (const tab of claudeTabs()) await vscode.window.tabGroups.close(tab, true);
  await sleep(5000);
  log('done', { session: s.id, users: userTexts(s).length, assistants: assistantTexts(s).length });
}

module.exports = { run };
