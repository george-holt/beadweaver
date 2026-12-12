#!/usr/bin/env node
'use strict';
/**
 * Installs the bead-workflow kit (kit/) into a repo, or reports how an installed copy has drifted.
 *
 *   node scripts/kit/install.js <repo> [--check] [--kit <dir>]
 *
 * Copies kit/ into <repo>/.claude/kit/, kit/commands/* into <repo>/.claude/commands/ and kit/agents/*
 * into <repo>/.claude/agents/; merges the hook entries of kit/settings.fragment.json into
 * <repo>/.claude/settings.json (existing entries are kept, none is duplicated; an entry that ran the old
 * working-tree resolver is moved to the new one) and installs hooks/run.js as <git-common-dir>/beadweaver/run.js,
 * the resolver those commands run from outside every working tree (bw-axzc.1); ignores the runtime state
 * directory in <repo>/.gitignore; writes .claude/kit/VERSION (the last git commit that touched the kit source). --check writes
 * nothing, names every drifted path and exits 1. Only <repo> is ever written; it does not commit there.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DEFAULT_KIT = path.join(__dirname, '..', '..', 'kit');
const GITIGNORE_LINE = '.claude/kit/hooks/state/';
const SKIP_DIRS = new Set(['state', 'node_modules']);
// Mirrors kit/hooks/lib/kit-config.js's decisionsConfig default; duplicated rather than required
// from the installed kit (a fixture --kit dir in tests need not carry hooks/lib/kit-config.js at all).
const DEFAULT_DECISIONS = { log: 'docs/decisions.md', archive: [], maxEntries: 40 };

function listFiles(root, sub = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, sub), { withFileTypes: true })) {
    const rel = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) out.push(...listFiles(root, rel));
    } else if (e.isFile()) out.push(rel);
  }
  return out.sort();
}

// The last commit that touched the kit dir, or 'unknown' when the kit is not inside a git checkout.
// Not HEAD (bw-tktz): committing the install itself moves HEAD, so a HEAD stamp drifts on every commit
// after the install although no kit file changed; this one changes exactly when kit/ does.
function kitVersion(kitDir) {
  const r = spawnSync('git', ['-C', kitDir, 'log', '-1', '--format=%H', '--', '.'], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : 'unknown';
}

// Every file the install is expected to hold: [relative path in repo, content bytes].
function plannedFiles(kitDir) {
  const planned = [];
  for (const rel of listFiles(kitDir)) {
    const bytes = fs.readFileSync(path.join(kitDir, rel));
    planned.push([`.claude/kit/${rel}`, bytes]);
    const m = /^(commands|agents)\/(.+)$/.exec(rel);
    if (m) planned.push([`.claude/${m[1]}/${m[2]}`, bytes]);
  }
  planned.push(['.claude/kit/VERSION', Buffer.from(`${kitVersion(kitDir)}\n`)]);
  return planned;
}

function readJson(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

// Adds fragment hooks to settings. A hook whose command is already registered for that event is left alone when
// it sits under the fragment's matcher; under a different matcher it is moved (same entry, so its other fields
// survive) to the fragment's matcher, and its old group is dropped if that leaves it empty. Other hooks in the old
// group stay put. A hook not registered yet joins the group with the fragment's matcher, or starts a new one.
// Returns a new object.
function mergeHooks(settings, fragment) {
  const merged = JSON.parse(JSON.stringify(settings));
  const matcherOf = (g) => g.matcher || '';
  for (const [event, groups] of Object.entries(fragment.hooks || {})) {
    merged.hooks = merged.hooks || {};
    const existing = (merged.hooks[event] = merged.hooks[event] || []);
    for (const g of groups) {
      for (const h of g.hooks) {
        const home = existing.find((x) => (x.hooks || []).some((e) => e.command === h.command));
        if (home && matcherOf(home) === matcherOf(g)) continue;
        let entry = h;
        if (home) {
          entry = home.hooks.find((e) => e.command === h.command);
          home.hooks = home.hooks.filter((e) => e !== entry);
          if (home.hooks.length === 0) existing.splice(existing.indexOf(home), 1);
        }
        const target = existing.find((x) => matcherOf(x) === matcherOf(g));
        if (target) target.hooks.push(entry);
        else existing.push({ ...g, hooks: [entry] });
      }
    }
  }
  return merged;
}

// bw-axzc.1: hook commands used to run the main checkout's working-tree resolver; they now run the one installed
// outside every working tree. An entry in the old form is renamed in place (timeout and matcher kept), or dropped
// when the new form is already there, so no installed settings.json keeps a branch-dependent guard.
const RESOLVER = '/beadweaver/run.js"';
const LEGACY_RESOLVER = '/../.claude/kit/hooks/run.js"';

function migrateLegacyCommands(settings, fragment) {
  const migrated = JSON.parse(JSON.stringify(settings));
  for (const [event, groups] of Object.entries(fragment.hooks || {})) {
    const existing = (migrated.hooks || {})[event];
    if (!existing) continue;
    const commands = groups.flatMap((g) => g.hooks.map((h) => h.command)).filter((c) => c.includes(RESOLVER));
    for (const command of commands) {
      const legacy = command.replace(RESOLVER, LEGACY_RESOLVER);
      for (const group of existing) {
        group.hooks = (group.hooks || []).filter((h) => {
          if (h.command !== legacy) return true;
          if (existing.some((x) => (x.hooks || []).some((e) => e.command === command))) return false;
          h.command = command;
          return true;
        });
      }
    }
    migrated.hooks[event] = existing.filter((g) => (g.hooks || []).length > 0);
  }
  return migrated;
}

/** The real path of `p` (symlinks resolved), or `p` itself when it cannot be read. */
function realOr(p) {
  try { return fs.realpathSync.native(p); } catch { return p; }
}

/** <git-common-dir>/beadweaver/run.js of `repo`, or null when it is not a git checkout. */
function resolverTarget(repo) {
  const r = spawnSync('git', ['-C', repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() ? path.join(r.stdout.trim(), 'beadweaver', 'run.js') : null;
}

function hasGitignoreLine(repo) {
  const f = path.join(repo, '.gitignore');
  // bw-ktzf: ignoring the whole installed kit (this repo) covers the state directory too.
  return fs.existsSync(f) && fs.readFileSync(f, 'utf8').split(/\r?\n/).some((l) => l === GITIGNORE_LINE || l === '.claude/kit/');
}

/** Installs (or with check, only compares). Returns the drifted paths, relative to the repo. */
function installKit(kitDir, repo, { check = false } = {}) {
  const drift = [];
  const fragmentFile = path.join(kitDir, 'settings.fragment.json');
  const fragment = fs.existsSync(fragmentFile) ? readJson(fragmentFile) : {};

  for (const [rel, bytes] of plannedFiles(kitDir)) {
    const dest = path.join(repo, rel);
    if (fs.existsSync(dest) && fs.readFileSync(dest).equals(bytes)) continue;
    drift.push(rel);
    if (check) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, bytes);
  }

  const settingsFile = path.join(repo, '.claude', 'settings.json');
  const current = readJson(settingsFile);
  const merged = mergeHooks(migrateLegacyCommands(current, fragment), fragment);
  if (JSON.stringify(merged) !== JSON.stringify(current)) {
    drift.push('.claude/settings.json');
    if (!check) {
      fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
      fs.writeFileSync(settingsFile, `${JSON.stringify(merged, null, 2)}\n`);
    }
  }

  // The resolver the hook commands run: outside every working tree, so no branch swaps it (bw-axzc.1).
  const resolver = resolverTarget(repo);
  const resolverSource = path.join(kitDir, 'hooks', 'run.js');
  if (resolver && fs.existsSync(resolverSource)) {
    const bytes = fs.readFileSync(resolverSource);
    if (!(fs.existsSync(resolver) && fs.readFileSync(resolver).equals(bytes))) {
      // Relative to the repo's real path: git prints /private/var/... where a macOS temp repo is named /var/... (bw-fuyk).
      drift.push(path.relative(realOr(repo), resolver).split(path.sep).join('/'));
      if (!check) {
        fs.mkdirSync(path.dirname(resolver), { recursive: true });
        fs.writeFileSync(resolver, bytes);
      }
    }
  }

  if (!hasGitignoreLine(repo)) {
    drift.push('.gitignore');
    if (!check) {
      const f = path.join(repo, '.gitignore');
      const old = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
      fs.writeFileSync(f, `${old}${old && !old.endsWith('\n') ? '\n' : ''}${GITIGNORE_LINE}\n`);
    }
  }

  // bw-ktzf: a repo that does not commit its installed kit keeps its own config at the tracked
  // .claude/kit-config.json; the install copies it in, so a fresh machine gets the repo's config, not a seeded default.
  const configSource = path.join(repo, '.claude', 'kit-config.json');
  if (fs.existsSync(configSource)) {
    const bytes = fs.readFileSync(configSource);
    const dest = path.join(repo, '.claude', 'kit', 'config.json');
    if (!(fs.existsSync(dest) && fs.readFileSync(dest).equals(bytes))) {
      drift.push('.claude/kit/config.json');
      if (!check) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, bytes);
      }
    }
  }

  drift.push(...installDecisions(kitDir, repo, { check }));
  return [...new Set(drift)];
}

/**
 * Decision-record setup (bw-tvqe.4): a new project gets the decision log and the config keys with
 * no manual steps. Seeds `decisions` (log/archive/maxEntries) and `components` (empty) in the
 * repo's kit config.json only when each key is entirely absent -- an existing key, however partial
 * or pointed elsewhere, is left exactly as the repo owner wrote it. Writes the configured log path
 * (the default, or wherever an existing `decisions.log` points) from kit/templates/decisions.md
 * only when nothing is there yet; an existing log is never touched. --check reports both kinds of
 * drift (missing config keys, missing log) without writing.
 */
function installDecisions(kitDir, repo, { check = false } = {}) {
  const drift = [];
  const configFile = path.join(repo, '.claude', 'kit', 'config.json');
  const config = readJson(configFile);
  let configChanged = false;
  if (config.decisions === undefined) {
    config.decisions = { ...DEFAULT_DECISIONS, archive: [] };
    configChanged = true;
  }
  if (config.components === undefined) {
    config.components = [];
    configChanged = true;
  }
  if (configChanged) {
    drift.push('.claude/kit/config.json');
    if (!check) {
      fs.mkdirSync(path.dirname(configFile), { recursive: true });
      fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
    }
  }

  const logRel = (config.decisions && typeof config.decisions.log === 'string' && config.decisions.log) || DEFAULT_DECISIONS.log;
  const logFile = path.join(repo, logRel);
  if (!fs.existsSync(logFile)) {
    drift.push(logRel);
    if (!check) {
      const templateFile = path.join(kitDir, 'templates', 'decisions.md');
      const template = fs.existsSync(templateFile) ? fs.readFileSync(templateFile) : Buffer.from('# Decisions\n');
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.writeFileSync(logFile, template);
    }
  }
  return drift;
}

function main(argv) {
  const args = argv.slice();
  const flag = (name) => {
    const i = args.indexOf(name);
    if (i < 0) return false;
    args.splice(i, 1);
    return true;
  };
  const check = flag('--check');
  let kitDir = DEFAULT_KIT;
  const k = args.indexOf('--kit');
  if (k >= 0) kitDir = path.resolve(args.splice(k, 2)[1]);
  if (args.length !== 1) {
    console.error('usage: node scripts/kit/install.js <repo> [--check] [--kit <dir>]');
    return 2;
  }
  const repo = path.resolve(args[0]);
  if (!fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) {
    console.error(`not a directory: ${repo}`);
    return 2;
  }
  const drift = installKit(kitDir, repo, { check });
  if (check) {
    for (const d of drift) console.log(`drift: ${d.split('/').join(path.sep)}`);
    console.log(drift.length ? `${drift.length} path(s) differ from the kit` : 'kit install is up to date');
    return drift.length ? 1 : 0;
  }
  console.log(drift.length ? `updated ${drift.length} path(s) in ${repo}` : `already up to date: ${repo}`);
  if (drift.includes('.claude/kit/config.json')) {
    const components = readJson(path.join(repo, '.claude', 'kit', 'config.json')).components;
    if (Array.isArray(components) && components.length === 0) {
      console.log('decisions.components is empty -- add {name, spec, paths[]} entries mapping source areas to their design pages.');
    }
  }
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { installKit, mergeHooks, migrateLegacyCommands, plannedFiles, GITIGNORE_LINE };
