#!/usr/bin/env node
'use strict';
/**
 * Registers (or removes) the UI-review MCP server in Claude Desktop's config (bw-hfum).
 *
 *   npm run ui-review:install                 adds mcpServers["beadweaver-ui-review"] = { command: "node", args: [<abs mcp-server.js>] }
 *   npm run ui-review:install -- --uninstall  removes only that entry
 *
 * The file is %APPDATA%\Claude\claude_desktop_config.json (macOS: ~/Library/Application Support/Claude, Linux:
 * ~/.config/Claude). Every other server and key is kept. A timestamped backup is written before any change, the file is
 * read back and checked, and a run that would change nothing writes nothing. Claude Desktop reads the file only at
 * start, so the human restarts it afterwards.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isBeadWorktree } = require('./preflight.js');

const KEY = 'beadweaver-ui-review';
const SERVER = path.resolve(__dirname, 'mcp-server.js');

/** Where Claude Desktop keeps its config; `appdata` overrides %APPDATA% (tests pass a temp dir). */
function configPath({ appdata, platform = process.platform, home = os.homedir() } = {}) {
  if (platform === 'win32') {
    const base = appdata ?? process.env.APPDATA;
    if (!base) throw new Error('APPDATA is not set');
    return path.join(base, 'Claude', 'claude_desktop_config.json');
  }
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  return path.join(home, '.config', 'Claude', 'claude_desktop_config.json');
}

const entry = (server) => ({ command: 'node', args: [server] });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function readConfig(file) {
  if (!fs.existsSync(file)) return undefined;
  const raw = fs.readFileSync(file, 'utf8');
  if (raw.trim() === '') return {};
  try {
    const v = JSON.parse(raw);
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('not a JSON object');
    return v;
  } catch (e) {
    throw new Error(`${file} is not valid JSON (${e.message}); not touching it. Fix or move it, then run again.`);
  }
}

function backup(file, now) {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const dest = `${file}.bak-${stamp}`;
  fs.copyFileSync(file, dest);
  return dest;
}

/** A warning when `server` lives in a bead worktree: Claude Desktop would keep serving that branch's build (bw-bknu). */
function worktreeWarning(server) {
  const root = path.resolve(path.dirname(server), '..', '..');
  if (!isBeadWorktree(root)) return undefined;
  return (
    `WARNING: ${root} is a bead worktree (under .beads/worktrees). Claude Desktop will serve this branch's build, and ` +
    'the worktree goes away when the bead is merged. Run `npm run ui-review:install` from the main checkout to serve that instead.'
  );
}

/**
 * @returns {{ file: string, changed: boolean, backup?: string, message: string }}
 */
function run({ uninstall = false, appdata, server = SERVER, now = new Date(), platform, home } = {}) {
  const file = configPath({ appdata, platform, home });
  const config = readConfig(file);
  const servers = config?.mcpServers && typeof config.mcpServers === 'object' ? config.mcpServers : {};
  const want = entry(server);

  if (uninstall) {
    if (!(KEY in servers)) return { file, changed: false, message: `${KEY} is not in ${file}; nothing to remove.` };
  } else if (same(servers[KEY], want)) {
    return { file, changed: false, message: `${KEY} is already installed in ${file}; nothing changed.` };
  }

  const bak = config !== undefined ? backup(file, now) : undefined;
  const next = { ...(config ?? {}) };
  const nextServers = { ...servers };
  if (uninstall) delete nextServers[KEY];
  else nextServers[KEY] = want;
  if (uninstall && Object.keys(nextServers).length === 0 && !config?.mcpServers) delete next.mcpServers;
  else next.mcpServers = nextServers;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');

  const back = readConfig(file);
  const got = back?.mcpServers?.[KEY];
  const ok = uninstall ? got === undefined : same(got, want);
  const others = Object.keys(servers).filter((k) => k !== KEY);
  if (!ok || !others.every((k) => same(back.mcpServers[k], servers[k]))) {
    throw new Error(`read back ${file} and it is not as written${bak ? `; the backup is ${bak}` : ''}`);
  }
  return {
    file,
    changed: true,
    backup: bak,
    message:
      `${uninstall ? 'Removed' : 'Installed'} ${KEY} in ${file} (read back: ok; other servers kept: ${others.length}).` +
      `${bak ? ` Backup: ${bak}.` : ''}\nRestart Claude Desktop (quit it from the tray, then open it) for the change to take effect.`,
  };
}

if (require.main === module) {
  try {
    const uninstall = process.argv.includes('--uninstall');
    const warning = worktreeWarning(SERVER);
    if (warning && !uninstall) console.warn(warning);
    console.log(run({ uninstall }).message);
  } catch (e) {
    console.error(`ui-review install failed: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { run, configPath, worktreeWarning, KEY, SERVER };
