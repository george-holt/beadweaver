#!/usr/bin/env node
'use strict';

/*
 * PreToolUse guard (matcher: Bash|PowerShell): denies the actions a repo's CLAUDE.md lists as
 * "Forbidden regardless of profile, no exception, ever", where the repo's kit config opts in with
 * `forbiddenActions` (lib/kit-config.js). Rules, each opted into by name:
 *
 *   force-push      git push --force / -f / --force-with-lease / --mirror, or a +refspec, to any branch;
 *   rewrite-pushed  git commit --amend, reset, rebase, branch -f, update-ref, filter-branch or filter-repo
 *                   that would drop or replace commits already on origin/<main|master>;
 *   visibility      gh repo edit --visibility <anything but private>, or gh api setting private=false /
 *                   visibility=<not private> on repos/<owner>/<repo>;
 *   publish         vsce publish, ovsx publish (direct, npx, node_modules/.bin), gh release create,
 *                   npm/pnpm/yarn publish;
 *   merge-into-bead with HEAD on a bead/* branch: git merge naming main/master/origin/main/origin/master,
 *                   or git pull that would merge (no --rebase, -r, pull.rebase or branch.<b>.rebase).
 *
 * merge-into-bead (bw-kmsq) is not on CLAUDE.md's list: it is here because a merge of main into a bead
 * branch never helps. Verify and the merge queue replay each bead commit onto origin/main, so the conflict
 * a merge commit resolved comes back (bw-vzhd.13, bw-eptd.11); a local rebase is the fix.
 *
 * Why (bw-vuuw): the list was prose only, so every session had to remember and self-apply it. Same
 * shape as bd-store-guard.js / process-kill-guard.js: deterministic state only, and anything it cannot
 * judge (no config, not a repo, a ref that does not resolve, unreadable stdin) is allowed. Opt-in per
 * repo because these are one repo's policy, not the kit's (bw-dtmc: a project convention does not live
 * in a global hook unconditionally).
 *
 * The config is read from the main checkout (the parent of `git rev-parse --git-common-dir`), not the
 * bead worktree, so a session cannot switch the guard off by editing its own worktree's copy -- the
 * same reason run.js runs the main checkout's hooks.
 *
 * Commands are split at ; && || | and newlines outside quotes (so a commit message quoting a forbidden
 * command is not judged), call operators and env/sudo prefixes are dropped, a leading cd/Set-Location
 * moves the cwd for later segments, and `bash -c`, `powershell -Command`, `pwsh -c`, `cmd /c` are
 * unwrapped and judged again. Not caught: another interpreter running git (node -e, python), a command
 * held in a variable, a GitHub web-UI change, a git alias.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { readStdinJson } = require('./lib/bd-common');
const { readKitConfig, forbiddenActionsConfig } = require('./lib/kit-config');

const GUARD = 'forbidden-actions-guard';
const SHARED = ['main', 'master'];
const RULE_SOURCE = 'CLAUDE.md, "Forbidden regardless of profile, no exception, ever"';

// Same tag format as bw-vzgs.1's kit/hooks/lib/rule-id.js ([rule:<guard>/<rule> kit:<sha7-or-src>]);
// inlined until that module lands, as process-kill-guard.js does.
function kitVersion() {
  try {
    const text = fs.readFileSync(path.join(__dirname, '..', 'VERSION'), 'utf8').trim();
    if (text) return text.slice(0, 7);
  } catch {
    /* not installed -- running from kit/ source */
  }
  return 'src';
}

// --- splitting and tokenizing -------------------------------------------------

/** Splits at ; && || | and newlines that are outside single or double quotes. */
function splitSegments(command) {
  const out = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      cur += c;
      continue;
    }
    if (c === ';' || c === '\n' || c === '\r' || c === '|' || (c === '&' && command[i + 1] === '&')) {
      out.push(cur);
      cur = '';
      if ((c === '|' || c === '&') && command[i + 1] === c) i++;
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Whitespace-split, keeping quoted runs together, quotes removed. */
function tokenize(text) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(text))) tokens.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
  return tokens;
}

function stripQuotes(s) {
  return s.replace(/^(['"])(.*)\1$/s, '$2');
}

/** The command word, lower-cased, without its directory or .exe/.cmd. */
function verbOf(token) {
  const bare = String(token).replace(/^[({]+/, '').replace(/\\/g, '/');
  return path.posix.basename(bare).toLowerCase().replace(/\.(?:exe|cmd)$/, '');
}

const PREFIXES = new Set(['&', '.', '(', '{', 'sudo', 'command', 'exec', 'nohup', 'env', 'wsl', 'time']);

function dropPrefixes(tokens) {
  let i = 0;
  while (i < tokens.length && (PREFIXES.has(tokens[i].toLowerCase()) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]))) i++;
  return tokens.slice(i);
}

// `powershell -Command "..."`, `pwsh -c ...`, `bash -c '...'`, `cmd /c ...`: the rest is judged as a command of its own.
const SHELL_WRAPPER = /^\s*(?:&\s*)?(?:\S*[\\/])?(?:powershell|pwsh|bash|sh|cmd)(?:\.exe)?\s(?:.*?\s)??(?:-c|-command|\/c|\/k)\s+(.*)$/is;

// --- git state (every failure is null: allow on ambiguity) ---------------------

function git(cwd, args) {
  try {
    const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    return r.status === 0 ? r.stdout.trim() : null;
  } catch {
    return null;
  }
}
const isAncestor = (cwd, a, b) => git(cwd, ['merge-base', '--is-ancestor', a, b]) !== null;
const resolve = (cwd, rev) => git(cwd, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]);
const currentBranch = (cwd) => git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']);

/** The shared branch `ref` names (main, refs/heads/main, ...), or null. */
function sharedName(ref) {
  const m = /^(?:refs\/heads\/)?(.+)$/.exec(String(ref || ''));
  return m && SHARED.includes(m[1]) ? m[1] : null;
}

/** origin/<branch>'s commit when <branch> is a shared branch with a pushed copy, else null. */
function pushedTip(cwd, branch) {
  return sharedName(branch) ? resolve(cwd, `refs/remotes/origin/${sharedName(branch)}`) : null;
}

/** Moving shared `branch` to `target` drops pushed commits unless origin's tip stays reachable from it. */
function moveDropsPushed(cwd, branch, target) {
  const tip = pushedTip(cwd, branch);
  if (!tip) return null;
  const to = resolve(cwd, target);
  if (!to) return null;
  return isAncestor(cwd, tip, to) ? null : { branch: sharedName(branch), tip };
}

// --- per-rule judges: each returns null or a description for the message ------

const GIT_GLOBAL_WITH_VALUE = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);

/** git argv after the command word -> { sub, args, cwd } with -C applied, or null. */
function gitInvocation(args, cwd) {
  let dir = cwd;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-C') {
      if (args[i + 1] !== undefined) dir = path.resolve(dir, args[++i]);
      continue;
    }
    if (GIT_GLOBAL_WITH_VALUE.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith('-')) continue;
    return { sub: a.toLowerCase(), args: args.slice(i + 1), cwd: dir };
  }
  return null;
}

const PUSH_WITH_VALUE = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);

function judgeForcePush(g) {
  if (g.sub !== 'push') return null;
  const positional = [];
  for (let i = 0; i < g.args.length; i++) {
    const a = g.args[i];
    if (PUSH_WITH_VALUE.has(a)) {
      i++;
      continue;
    }
    if (a === '--force' || a === '--mirror' || /^--force-with-lease(?:=|$)/.test(a)) return true;
    if (/^-[A-Za-z]+$/.test(a) && a.includes('f')) return true;
    if (!a.startsWith('-')) positional.push(a);
  }
  return positional.slice(1).some((r) => r.startsWith('+')) || null;
}

const REBASE_CONTROL = new Set(['--continue', '--abort', '--skip', '--quit', '--edit-todo', '--show-current-patch']);
const REBASE_WITH_VALUE = new Set(['--onto', '-s', '--strategy', '-X', '--strategy-option', '-x', '--exec', '--empty']);

function judgeRewrite(g) {
  const { sub, args, cwd } = g;
  const here = () => currentBranch(cwd);
  if (sub === 'commit') {
    if (!args.includes('--amend')) return null;
    const branch = here();
    const tip = pushedTip(cwd, branch);
    const head = resolve(cwd, 'HEAD');
    return tip && head && isAncestor(cwd, head, tip) ? { branch: sharedName(branch), tip } : null;
  }
  if (sub === 'reset') {
    const dash = args.indexOf('--');
    const before = dash < 0 ? args : args.slice(0, dash);
    if (dash >= 0 && dash < args.length - 1) return null; // git reset [<commit>] -- <paths>: the branch does not move
    const positional = before.filter((a) => !a.startsWith('-'));
    // No commit: resets to HEAD. Two or more: <commit> <paths>. A lone path fails to resolve as a commit.
    if (positional.length !== 1 || before.some((a) => a === '-p' || a === '--patch')) return null;
    return moveDropsPushed(cwd, here(), positional[0]);
  }
  if (sub === 'rebase') {
    if (args.some((a) => REBASE_CONTROL.has(a))) return null;
    const positional = [];
    for (let i = 0; i < args.length; i++) {
      if (REBASE_WITH_VALUE.has(args[i])) i++;
      else if (!args[i].startsWith('-')) positional.push(args[i]);
    }
    const branch = positional[1] || here();
    const tip = pushedTip(cwd, branch);
    if (!tip) return null;
    const head = resolve(cwd, positional[1] || 'HEAD');
    if (!head) return null;
    if (args.includes('--root')) return { branch: sharedName(branch), tip };
    const upstream = resolve(cwd, positional[0] || '@{upstream}');
    if (!upstream) return null;
    const base = git(cwd, ['merge-base', upstream, head]);
    const pushed = git(cwd, ['merge-base', tip, head]);
    // Rebase replays base..head; it rewrites a pushed commit when the pushed part of head reaches past base.
    return base && pushed && base !== pushed && isAncestor(cwd, base, pushed) ? { branch: sharedName(branch), tip } : null;
  }
  if (sub === 'branch') {
    if (!args.some((a) => a === '-f' || a === '--force' || a === '-C')) return null;
    const positional = args.filter((a) => !a.startsWith('-'));
    if (positional.length < 1) return null;
    return moveDropsPushed(cwd, positional[0], positional[1] || 'HEAD');
  }
  if (sub === 'update-ref') {
    const positional = args.filter((a) => !a.startsWith('-'));
    if (args.includes('-d') || args.includes('--stdin') || positional.length < 2) return null;
    return moveDropsPushed(cwd, positional[0], positional[1]);
  }
  if (sub === 'filter-branch' || sub === 'filter-repo') {
    const shared = SHARED.map((b) => ({ branch: b, tip: resolve(cwd, `refs/remotes/origin/${b}`) })).filter((s) => s.tip);
    if (!shared.length) return null;
    if (sub === 'filter-repo') return shared[0]; // rewrites every ref unless told otherwise
    const dash = args.indexOf('--');
    const revs = dash >= 0 ? args.slice(dash + 1) : args;
    const named = revs.find((a) => a === '--all' || a === '--branches' || sharedName(a));
    if (named) return shared.find((s) => s.branch === sharedName(named)) || shared[0];
    const onShared = shared.find((s) => s.branch === here());
    return dash < 0 && onShared ? onShared : revs.includes('HEAD') && onShared ? onShared : null;
  }
  return null;
}

const MERGE_CONTROL = new Set(['--abort', '--continue', '--quit']);
const MERGE_WITH_VALUE = new Set(['-m', '-F', '--file', '-s', '--strategy', '-X', '--strategy-option', '--cleanup', '--into-name']);
const SHARED_MERGE_REFS = /^(?:refs\/heads\/|(?:refs\/)?remotes\/origin\/|origin\/)?(main|master)$/;

/** Whether `git pull` with these args rebases, the later of --rebase/--no-rebase winning, then config. */
function pullRebases(args, cwd, branch) {
  let flag = null;
  for (const a of args) {
    if (a === '--rebase' || a === '-r' || /^--rebase=(?!false$)/.test(a)) flag = true;
    else if (a === '--no-rebase' || a === '--rebase=false') flag = false;
  }
  if (flag !== null) return flag;
  const configured = git(cwd, ['config', '--get', `branch.${branch}.rebase`]) || git(cwd, ['config', '--get', 'pull.rebase']);
  return configured !== null && configured.toLowerCase() !== 'false';
}

/** On a bead/* branch: a merge of a shared branch into it, or a pull that merges; { branch, what } or null. */
function judgeMergeIntoBead(g) {
  if (g.sub !== 'merge' && g.sub !== 'pull') return null;
  if (g.args.includes('--ff-only')) return null; // cannot make a merge commit
  if (g.sub === 'merge' && g.args.some((a) => MERGE_CONTROL.has(a))) return null;
  const branch = currentBranch(g.cwd);
  if (!branch || !branch.startsWith('bead/')) return null;
  if (g.sub === 'pull') return pullRebases(g.args, g.cwd, branch) ? null : { branch, what: 'git pull' };
  for (let i = 0; i < g.args.length; i++) {
    const a = g.args[i];
    if (MERGE_WITH_VALUE.has(a)) i++;
    else if (!a.startsWith('-') && SHARED_MERGE_REFS.test(a)) return { branch, what: a };
  }
  return null;
}

/** For gh argv after the command word: what changes visibility away from private, or null. */
function judgeVisibility(args) {
  const [group, verb] = args;
  if (group === 'repo' && verb === 'edit') {
    for (let i = 2; i < args.length; i++) {
      const m = /^--visibility(?:=(.*))?$/.exec(args[i]);
      if (!m) continue;
      const v = m[1] !== undefined ? m[1] : args[i + 1];
      if (v !== undefined && stripQuotes(v).toLowerCase() !== 'private') return true;
    }
    return null;
  }
  if (group === 'api') {
    const rest = args.slice(1);
    const fields = [];
    let target = null;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      const m = /^(-f|-F|--field|--raw-field)(?:=(.*))?$/.exec(a);
      if (m) {
        const v = m[2] !== undefined ? m[2] : rest[++i];
        if (v !== undefined) fields.push(stripQuotes(v));
        continue;
      }
      if (/^(-X|--method|-H|--header|--hostname|--jq|-q|--template|-t|--input|--cache|-p|--preview)$/.test(a)) {
        i++;
        continue;
      }
      if (!a.startsWith('-') && target === null) target = a;
    }
    if (!target || !/^\/?repos\/[^/\s]+\/[^/\s]+\/?$/.test(target)) return null;
    return fields.some((f) => /^private=false$/i.test(f) || /^visibility=(?!private$)/i.test(f)) || null;
  }
  return null;
}

const NPX = new Set(['npx', 'pnpx', 'bunx']);
const NPX_WITH_VALUE = new Set(['-p', '--package', '-c', '--call', '--cache', '--registry']);

/** The command a package runner (npx @vscode/vsce publish, pnpm dlx ovsx ...) runs, as tokens; else the tokens. */
function unwrapRunner(tokens) {
  const verb = verbOf(tokens[0] || '');
  let rest = null;
  if (NPX.has(verb)) rest = tokens.slice(1);
  else if ((verb === 'pnpm' || verb === 'yarn') && tokens[1] === 'dlx') rest = tokens.slice(2);
  else if (verb === 'npm' && (tokens[1] === 'exec' || tokens[1] === 'x')) rest = tokens.slice(2);
  if (!rest) return tokens;
  let i = 0;
  while (i < rest.length && rest[i].startsWith('-')) i += NPX_WITH_VALUE.has(rest[i]) ? 2 : 1;
  if (rest[i] === '--') i++;
  if (i >= rest.length) return tokens;
  const pkg = rest[i].replace(/^(@[^/]+\/)?([^@]+)(@.*)?$/, '$2');
  return [pkg, ...rest.slice(i + 1)];
}

function judgePublish(tokens) {
  const t = unwrapRunner(tokens);
  const verb = verbOf(t[0] || '');
  const first = t.slice(1).find((a) => !a.startsWith('-'));
  if ((verb === 'vsce' || verb === 'ovsx') && first === 'publish') return true;
  if (verb === 'gh' && t[1] === 'release' && t[2] === 'create') return true;
  if ((verb === 'npm' || verb === 'pnpm') && first === 'publish') return true;
  if (verb === 'yarn' && (first === 'publish' || (first === 'npm' && t.slice(2).find((a) => !a.startsWith('-')) === 'publish'))) return true;
  return null;
}

// --- driver -------------------------------------------------------------------

/** The first forbidden action in `command` under `rules`: { rule, text, detail }, or null. */
function judgeCommand(command, rules, cwd) {
  if (typeof command !== 'string' || !command.trim()) return null;
  let dir = cwd;
  for (const segment of splitSegments(command)) {
    const wrapped = SHELL_WRAPPER.exec(segment);
    if (wrapped) {
      const inner = judgeCommand(stripQuotes(wrapped[1].trim()), rules, dir);
      if (inner) return inner;
      continue;
    }
    const tokens = dropPrefixes(tokenize(segment));
    if (!tokens.length) continue;
    const verb = verbOf(tokens[0]);
    const args = tokens.slice(1);
    if ((verb === 'cd' || verb === 'set-location' || verb === 'sl' || verb === 'pushd') && args[0] && !args[0].startsWith('-')) {
      if (dir) dir = path.resolve(dir, args[0]);
      continue;
    }
    if (verb === 'git') {
      const g = gitInvocation(args, dir || process.cwd());
      if (!g) continue;
      if (rules.includes('force-push') && judgeForcePush(g)) return { rule: 'force-push', text: segment };
      if (rules.includes('rewrite-pushed')) {
        const hit = judgeRewrite(g);
        if (hit) return { rule: 'rewrite-pushed', text: segment, detail: hit };
      }
      if (rules.includes('merge-into-bead')) {
        const hit = judgeMergeIntoBead(g);
        if (hit) return { rule: 'merge-into-bead', text: segment, detail: hit };
      }
      continue;
    }
    if (verb === 'gh' && rules.includes('visibility') && judgeVisibility(args)) return { rule: 'visibility', text: segment };
    if (rules.includes('publish') && judgePublish(tokens)) return { rule: 'publish', text: segment };
  }
  return null;
}

function denyReason(hit) {
  const tag = `[rule:${GUARD}/${hit.rule} kit:${kitVersion()}]`;
  const byHand = `If the user has explicitly asked for exactly this in this conversation, they run it themselves: ` +
    `type ! ${hit.text} in the prompt (it runs in their terminal, not as a tool call).`;
  switch (hit.rule) {
    case 'force-push':
      return `Force-pushing is forbidden here, to any branch (${hit.text}): ${RULE_SOURCE}. A force-push overwrites ` +
        'commits on the remote that others may already have. Push to a new branch name instead, or hand off and ' +
        `let the merge queue land the work. ${tag}`;
    case 'rewrite-pushed':
      return `Rewriting history already pushed to ${hit.detail.branch} is forbidden (${hit.text}): ${RULE_SOURCE}. ` +
        `This would replace or drop commits that are already on origin/${hit.detail.branch} ` +
        `(at ${hit.detail.tip.slice(0, 7)}). Make a new commit instead -- git revert <sha> undoes one. ${tag}`;
    case 'merge-into-bead':
      return `Merging main into bead branch ${hit.detail.branch} is denied (${hit.text}; kit/POLICY.md, ` +
        '"Forbidden-actions guard", merge-into-bead). Verify and the merge queue replay each bead commit onto ' +
        'origin/main, so the conflict a merge commit resolves comes back there. Rebase the bead branch locally ' +
        'instead: git fetch origin, then git rebase origin/main (or git pull --rebase). Rebasing a bead branch is ' +
        'allowed and needs no force-push: the queue squash-merges the local branch. ' +
        `${tag}`;
    case 'visibility':
      return `Changing the repo's visibility away from private is forbidden (${hit.text}): ${RULE_SOURCE} -- ` +
        `the repo stays private. ${byHand} ${tag}`;
    default:
      return `Publishing is forbidden (${hit.text}): ${RULE_SOURCE} -- nothing is published to the VS Code ` +
        `Marketplace, Open VSX, npm or a GitHub release unless the user explicitly asks in the current conversation. ` +
        `${byHand} ${tag}`;
  }
}

/** The main checkout's root for `dir` (where run.js runs hooks from), or null outside a repo. */
function mainRoot(dir) {
  const common = git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return common ? path.dirname(common) : null;
}

function rulesFor(cwd) {
  try {
    return forbiddenActionsConfig(readKitConfig(mainRoot(cwd) || cwd));
  } catch {
    return []; // a malformed config enforces nothing, as every kit config key does
  }
}

function main() {
  const input = readStdinJson() || {};
  if (input.tool_name !== 'Bash' && input.tool_name !== 'PowerShell') return;
  const command = input.tool_input && input.tool_input.command;
  if (typeof command !== 'string' || !command.trim()) return;
  const cwd = input.cwd || process.cwd();
  const rules = rulesFor(cwd);
  if (!rules.length) return;
  const hit = judgeCommand(command, rules, cwd);
  if (!hit) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: denyReason(hit),
    },
  }));
}

if (require.main === module) main();

module.exports = { judgeCommand, splitSegments };
