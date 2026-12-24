#!/usr/bin/env node
'use strict';
/*
 * bw-dhns.12: the PreToolUse hook of a bounded Linux session (src/dispatch/boundary.ts). Claude Code's sandbox confines
 * shell commands only; the Write and Edit tools run outside it, so they are refused here outside what the session may
 * write. Exit 0: allowed. Exit 2: refused, the reason on stderr. Anything it cannot work out is refused.
 *
 *   node write-gate.js [<folder the session may also write>...]
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** `file` with every link in it followed as the OS would, including a link to a file that is not there yet. */
function real(file) {
  const { root } = path.parse(file);
  const parts = file.slice(root.length).split(/[\\/]+/).filter(Boolean);
  let at = root;
  let links = 0;
  while (parts.length) {
    const part = parts.shift();
    if (part === '.') continue;
    if (part === '..') {
      at = path.dirname(at);
      continue;
    }
    const next = path.join(at, part);
    let stat;
    try {
      stat = fs.lstatSync(next);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    if (!stat || !stat.isSymbolicLink()) {
      at = next;
      continue;
    }
    if (++links > 40) throw new Error(`too many links in ${file}`);
    const to = path.resolve(at, fs.readlinkSync(next));
    const toRoot = path.parse(to).root;
    parts.unshift(...to.slice(toRoot.length).split(/[\\/]+/).filter(Boolean));
    at = toRoot;
  }
  return at;
}

const within = (file, dir) => {
  const rel = path.relative(dir, file);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};

/**
 * Whether the session may write `file`, which is absolute or relative to `cwd`.
 * @param {string} file
 * @param {{ cwd: string, env?: NodeJS.ProcessEnv, also?: string[] }} o
 */
function allowed(file, { cwd, env = process.env, also = [] }) {
  if (!env.CLAUDE_PROJECT_DIR) throw new Error('CLAUDE_PROJECT_DIR is not set, so the worktree is not known');
  const config = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  // Claude Code's temp is claude-<uid> under CLAUDE_CODE_TMPDIR, else under /tmp or the user's TMPDIR.
  const temps = (env.CLAUDE_CODE_TMPDIR ? [env.CLAUDE_CODE_TMPDIR] : ['/tmp', env.TMPDIR || os.tmpdir()]).map((d) => path.join(d, `claude-${process.getuid ? process.getuid() : 0}`));
  const open = [env.CLAUDE_PROJECT_DIR, ...temps, path.join(config, 'plans'), ...also].map((d) => real(path.resolve(d)));
  const projects = real(path.resolve(config, 'projects'));
  // Claude Code's memory of a project: <config>/projects/<project>/memory/.
  const memory = (f) => within(f, projects) && path.relative(projects, f).split(path.sep)[1] === 'memory';
  // Both readings of a path with `..` after a link: as written and as the OS walks it.
  const raw = path.isAbsolute(file) ? file : `${cwd}${path.sep}${file}`;
  return [real(path.resolve(cwd, file)), real(raw)].every((f) => open.some((d) => within(f, d)) || memory(f));
}

function main() {
  const call = JSON.parse(fs.readFileSync(0, 'utf8'));
  const file = call.tool_input && (call.tool_input.file_path || call.tool_input.notebook_path);
  if (typeof file !== 'string') throw new Error(`${call.tool_name} names no file`);
  if (allowed(file, { cwd: call.cwd, also: process.argv.slice(2) })) return 0;
  process.stderr.write(`Beadweaver write gate: ${file} is outside the worktree, and this session may not write there. Keep files in the worktree, or in the scratchpad if they are temporary.\n`);
  return 2;
}

if (require.main === module) {
  let code;
  try {
    code = main();
  } catch (e) {
    process.stderr.write(`Beadweaver write gate: refused, since the call could not be checked: ${e.message}\n`);
    code = 2;
  }
  process.exit(code);
}

module.exports = { allowed, real };
