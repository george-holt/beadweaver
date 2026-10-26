'use strict';

/*
 * bw-vkbn probe. Activated in a NEW VS Code window on the user's normal profile (the Claude Code
 * extension and its login are needed). Drives throwaway Claude sessions (never a bead's) through
 * two hosts and verifies every step from the transcript file, Claude's own per-process status
 * files (~/.claude/sessions/<pid>.json: status idle | busy | waiting) and the OS process list.
 *
 * Sessions: `listed` is created interactively in the window's own workspace folder during T0, so
 * the Claude tab's session list contains it (the tab excludes `claude -p` sessions unless
 * claudeCode.claudeProcessWrapper is set; run 3 learned that). `foreign` was started in another
 * folder: the cross-folder case a dispatched bead's worktree session is in, seen from the main checkout.
 *
 *   T0 terminal `claude`, wait idle, teach the word, learn the new session id
 *   T1 hidden terminal `claude --resume <listed>`, wait idle     T2 recall ("pineapple")
 *   T3 hide, show, recall                                          T4 /exit, process gone
 *   G1 claude-vscode.editor.open(listed, prompt): which session id did the tab attach? recall
 *   G2 tab inactive, then brought back by id                      G3 close the tab, reopen by id, recall
 *   G4 close the tab, terminal on the same id, recall
 *   F1 tab open(foreign, prompt)                                   F2 terminal `claude --resume <foreign>` here, recall
 *
 * Config file (written by run-session-hosts.js): %TEMP%/bw-spike-session-hosts.json. Log: JSON lines;
 * the last line is {"step":"done"}.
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
const REPLY_MS = 120000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
let qn = 0;

function log(step, data) {
  const line = JSON.stringify({ at: now(), step, ...data });
  fs.appendFileSync(LOG, line + '\n');
  console.log('[bw-vkbn]', line);
}

// ---- transcripts ----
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
      /* partial line */
    }
  }
  return out;
}
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join(' ') : '');
const assistantTexts = (s) => transcript(s.transcript).filter((o) => o.type === 'assistant' && o.message && textOf(o.message.content).trim()).map((o) => textOf(o.message.content).trim());
const userTexts = (s) => transcript(s.transcript).filter((o) => o.type === 'user' && o.message && textOf(o.message.content).trim()).map((o) => textOf(o.message.content).trim());
const lastUserCwd = (s) => {
  const users = transcript(s.transcript).filter((o) => o.type === 'user' && o.cwd);
  return users.length ? users[users.length - 1].cwd : undefined;
};
const slugDir = (cwd) => path.join(CLAUDE_DIR, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));

// ---- Claude's per-process status files ----
const norm = (p) => String(p || '').replace(/\//g, '\\').toLowerCase();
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
const brief = (f) => (f ? { pid: f.pid, sessionId: f.sessionId, status: f.status, entrypoint: f.entrypoint, cwd: f.cwd, startedAt: f.startedAt } : undefined);
/** The status file for a session id, if that process is alive. */
function fileFor(sessionId) {
  return sessionFiles().filter((f) => f.sessionId === sessionId && pidAlive(f.pid)).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))[0];
}
/** Live status files for this cwd and entrypoint, newest first. */
function filesFor(cwd, entrypoint) {
  return sessionFiles().filter((f) => norm(f.cwd) === norm(cwd) && (!entrypoint || f.entrypoint === entrypoint) && pidAlive(f.pid)).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
}
function pidAlive(pid) {
  try {
    const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
    return out.includes(String(pid));
  } catch {
    return false;
  }
}
function sessionPids(s) {
  try {
    const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.Name -match 'claude' -and $_.CommandLine -match '${s.id}' } | ForEach-Object { "$($_.ProcessId):$($_.Name)" }`;
    const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
    return out.split(/\s+/).filter(Boolean);
  } catch (e) {
    return ['error: ' + String(e.message || e).slice(0, 80)];
  }
}

async function waitFor(pred, timeoutMs, every = 1000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = pred();
    if (v) return v;
    await sleep(every);
  }
  return undefined;
}
async function waitForReply(s, before, timeoutMs) {
  return waitFor(() => {
    const a = assistantTexts(s);
    return a.length > before ? a[a.length - 1] : undefined;
  }, timeoutMs);
}
/** Waits for a live status file for the session (or, before the id is known, for cwd+entrypoint) to read idle. */
async function waitIdle(find, timeoutMs) {
  let last;
  const f = await waitFor(() => {
    const x = find();
    last = x;
    return x && x.status === 'idle' ? x : undefined;
  }, timeoutMs);
  return { idle: f, lastSeen: brief(last) };
}
const recallQ = () => `Question ${++qn}: which single word did I ask you to reply with at the very start of this conversation? Answer with that one word only, nothing else.`;

function stripEnv() {
  const env = {};
  for (const k of Object.keys(process.env)) {
    if (/^CLAUDE/i.test(k) || k === 'ELECTRON_RUN_AS_NODE') env[k] = null;
  }
  return env;
}
function claudeTabs() {
  const tabs = [];
  for (const g of vscode.window.tabGroups.all) for (const t of g.tabs) if (t.input instanceof vscode.TabInputWebview && /claude/i.test(t.input.viewType)) tabs.push(t);
  return tabs;
}
const tabInfo = (t) => ({ label: t.label, active: t.isActive, group: t.group.viewColumn });

// ---- terminal host ----
async function terminalHost(s, label, show, command) {
  const terminal = vscode.window.createTerminal({ name: `spike ${(s.id || 'new').slice(0, 8)}`, cwd: CWD, hideFromUser: true, env: stripEnv() });
  if (show) terminal.show();
  terminal.sendText(command);
  const { idle, lastSeen } = await waitIdle(() => (s.id ? fileFor(s.id) : filesFor(CWD, 'cli')[0]), 90000);
  const pid = await terminal.processId;
  log(label, { host: 'terminal', session: s.name, command, cwd: CWD, shellPid: pid, idleWithin90s: Boolean(idle), statusFile: brief(idle) || lastSeen || 'none', hiddenFromUser: !show, activeTerminalIsThis: vscode.window.activeTerminal === terminal });
  await sleep(2000);
  return terminal;
}
/** Types a question once the session is idle; reports whether the TUI went busy (input delivered) and what it answered. */
async function ask(s, terminal, label) {
  const ready = await waitIdle(() => fileFor(s.id), 60000);
  const before = assistantTexts(s).length;
  const usersBefore = userTexts(s).length;
  terminal.sendText(recallQ());
  const wentBusy = await waitFor(() => {
    const f = fileFor(s.id);
    return f && f.status !== 'idle' ? f.status : undefined;
  }, 20000, 300);
  const reply = await waitForReply(s, before, REPLY_MS);
  log(label, { host: 'terminal', session: s.name, idleBeforeTyping: Boolean(ready.idle), statusAfterTyping: wentBusy || 'stayed idle (input not delivered?)', userTurnsAdded: userTexts(s).length - usersBefore, reply: reply ?? `no reply within ${REPLY_MS / 1000}s`, memoryIntact: reply ? reply.toLowerCase().includes(WORD) : false, cwdRecorded: lastUserCwd(s), statusFile: brief(fileFor(s.id)) });
}
async function endTerminal(s, terminal, label) {
  await waitIdle(() => fileFor(s.id), 30000);
  terminal.sendText('/exit');
  const gone = await waitFor(() => (fileFor(s.id) ? undefined : true), 30000);
  if (!gone) terminal.dispose();
  await sleep(2000);
  log(label, { host: 'terminal', session: s.name, exitedOnSlashExit: Boolean(gone), disposedInstead: !gone, statusFileAfter: brief(fileFor(s.id)) || 'none', sessionPids: sessionPids(s) });
}

// ---- Claude tab host ----
async function tabOpen(s, label, withPrompt) {
  const before = assistantTexts(s).length;
  const tabFilesBefore = filesFor(CWD, 'claude-vscode').map((f) => f.pid);
  let error;
  try {
    if (withPrompt) await vscode.commands.executeCommand(OPEN_CMD, s.id, recallQ());
    else await vscode.commands.executeCommand(OPEN_CMD, s.id);
  } catch (e) {
    error = String(e.message || e).slice(0, 200);
  }
  const attached = await waitFor(() => filesFor(CWD, 'claude-vscode').find((f) => !tabFilesBefore.includes(f.pid)), 30000);
  const tabs = claudeTabs().map(tabInfo);
  const reply = withPrompt ? await waitForReply(s, before, REPLY_MS) : undefined;
  log(label, { host: 'tab', session: s.name, openError: error, claudeTabs: tabs, tabProcess: brief(attached) || 'no new tab process within 30s', attachedToOurId: attached ? attached.sessionId === s.id : undefined, promptSent: withPrompt, reply: withPrompt ? reply ?? `no reply within ${REPLY_MS / 1000}s` : undefined, memoryIntact: reply ? reply.toLowerCase().includes(WORD) : undefined, cwdRecorded: lastUserCwd(s), statusFile: brief(fileFor(s.id)) });
  return attached;
}
async function closeTabs() {
  for (const tab of claudeTabs()) await vscode.window.tabGroups.close(tab, true);
}

async function run() {
  const foreign = { name: 'foreign', ...config.foreign };
  log('start', { foreign, cwd: CWD, vscode: vscode.version, workspace: (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath), liveStatusFiles: sessionFiles().filter((f) => pidAlive(f.pid)).map(brief) });
  const cmds = await vscode.commands.getCommands(true);
  log('commands', { openCmd: cmds.includes(OPEN_CMD) });

  // T0: create the listed session interactively in this folder.
  const listed = { name: 'listed', id: undefined, transcript: undefined };
  const known = new Set(fs.existsSync(slugDir(CWD)) ? fs.readdirSync(slugDir(CWD)) : []);
  const t0 = await terminalHost(listed, 'T0.open', true, 'claude');
  const first = filesFor(CWD, 'cli')[0];
  if (!first) throw new Error('T0: no idle interactive claude in the workspace folder');
  listed.id = first.sessionId;
  listed.transcript = path.join(slugDir(CWD), `${listed.id}.jsonl`);
  t0.sendText(`Reply with exactly the word: ${WORD}`);
  const taught = await waitForReply(listed, 0, REPLY_MS);
  log('T0.taught', { session: listed.id, transcript: listed.transcript, transcriptExists: fs.existsSync(listed.transcript), newFilesInSlug: fs.existsSync(slugDir(CWD)) ? fs.readdirSync(slugDir(CWD)).filter((n) => !known.has(n)) : [], reply: taught ?? 'no reply', statusFile: brief(fileFor(listed.id)) });
  await endTerminal(listed, t0, 'T0.exit');

  const t = await terminalHost(listed, 'T1.open', false, `claude --resume ${listed.id}`);
  await ask(listed, t, 'T2.recall');
  t.hide();
  await sleep(1500);
  log('T3.hidden', { activeTerminalIsThis: vscode.window.activeTerminal === t, stillInWindowTerminals: vscode.window.terminals.includes(t), statusFile: brief(fileFor(listed.id)) });
  t.show();
  await sleep(1500);
  log('T3.shown', { activeTerminalIsThis: vscode.window.activeTerminal === t });
  await ask(listed, t, 'T3.recall');
  await endTerminal(listed, t, 'T4.exit');

  await tabOpen(listed, 'G1.open', true);
  const logDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(LOG));
  await vscode.window.showTextDocument(logDoc, { preview: false });
  await sleep(1500);
  log('G2.inactive', { claudeTabs: claudeTabs().map(tabInfo), statusFile: brief(fileFor(listed.id)) });
  await tabOpen(listed, 'G2.broughtBack', false);
  const tabProcsOpen = filesFor(CWD, 'claude-vscode').map(brief);
  await closeTabs();
  await sleep(8000);
  log('G3.closed', { claudeTabsAfterClose: claudeTabs().map(tabInfo), tabProcessesWhileOpen: tabProcsOpen, tabProcessesAfterClose: filesFor(CWD, 'claude-vscode').map(brief), ourSessionStillLive: Boolean(fileFor(listed.id)) });
  await tabOpen(listed, 'G3.reopen', true);
  await closeTabs();
  const gone = await waitFor(() => (fileFor(listed.id) ? undefined : true), 30000);
  log('G4.closed', { ourProcessGoneWithin30s: Boolean(gone), statusFile: brief(fileFor(listed.id)) || 'none' });
  const t2 = await terminalHost(listed, 'G4.open', true, `claude --resume ${listed.id}`);
  await ask(listed, t2, 'G4.recall');
  await endTerminal(listed, t2, 'G4.exit');

  await tabOpen(foreign, 'F1.tab', true);
  await closeTabs();
  await sleep(3000);
  const t3 = await terminalHost(foreign, 'F2.open', true, `claude --resume ${foreign.id}`);
  await ask(foreign, t3, 'F2.recall');
  await endTerminal(foreign, t3, 'F2.exit');
  log('done', { listed: listed.id, assistantAtEnd: { listed: assistantTexts(listed).length, foreign: assistantTexts(foreign).length } });
}

function activate() {
  if (!config.foreign || !config.cwd) {
    log('unconfigured', { configPath: CONFIG_PATH, configFound: Object.keys(config).length > 0 });
    return;
  }
  if (config.consumedAt) {
    log('skipped', { reason: 'config already consumed by an earlier window', consumedAt: config.consumedAt });
    return;
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify({ ...config, consumedAt: now() }));
  const runner = config.mode === 'input' ? require('./input.js').run : config.mode === 'gui' ? require('./gui.js').run : run;
  setTimeout(() => {
    runner().catch((e) => log('error', { message: String(e && e.stack ? e.stack : e).slice(0, 600) }));
  }, 3000);
}

module.exports = { activate, deactivate() {} };
