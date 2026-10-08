#!/usr/bin/env node
'use strict';
/**
 * Installs the bead-workflow kit (kit/) into a repo, or reports how an installed copy has drifted.
 *
 *   node scripts/kit/install.js <repo> [--check] [--kit <dir>]
 *
 * Copies kit/ into <repo>/.claude/kit/, kit/commands/* into <repo>/.claude/commands/ and kit/agents/*
 * into <repo>/.claude/agents/; merges the hook entries of kit/settings.fragment.json into
 * <repo>/.claude/settings.json (existing entries are kept, none is duplicated); ignores the runtime state
 * directory in <repo>/.gitignore; writes .claude/kit/VERSION (the kit source's git commit). --check writes
 * nothing, names every drifted path and exits 1. Only <repo> is ever written; it does not commit there.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DEFAULT_KIT = path.join(__dirname, '..', '..', 'kit');
const GITIGNORE_LINE = '.claude/kit/hooks/state/';
const SKIP_DIRS = new Set(['state', 'node_modules']);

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

// The kit's git commit, or 'unknown' when the kit is not inside a git checkout.
function kitVersion(kitDir) {
  const r = spawnSync('git', ['-C', kitDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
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

// Adds fragment hooks to settings: a hook is skipped when its command is already registered for that event,
// otherwise it joins the existing group with the same matcher (or starts a new group). Returns a new object.
function mergeHooks(settings, fragment) {
  const merged = JSON.parse(JSON.stringify(settings));
  for (const [event, groups] of Object.entries(fragment.hooks || {})) {
    merged.hooks = merged.hooks || {};
    const existing = (merged.hooks[event] = merged.hooks[event] || []);
    const have = new Set(existing.flatMap((g) => (g.hooks || []).map((h) => h.command)));
    for (const g of groups) {
      for (const h of g.hooks) {
        if (have.has(h.command)) continue;
        have.add(h.command);
        const target = existing.find((x) => (x.matcher || '') === (g.matcher || ''));
        if (target) target.hooks.push(h);
        else existing.push({ ...g, hooks: [h] });
      }
    }
  }
  return merged;
}

function hasGitignoreLine(repo) {
  const f = path.join(repo, '.gitignore');
  return fs.existsSync(f) && fs.readFileSync(f, 'utf8').split(/\r?\n/).includes(GITIGNORE_LINE);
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
  const merged = mergeHooks(current, fragment);
  if (JSON.stringify(merged) !== JSON.stringify(current)) {
    drift.push('.claude/settings.json');
    if (!check) {
      fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
      fs.writeFileSync(settingsFile, `${JSON.stringify(merged, null, 2)}\n`);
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
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { installKit, mergeHooks, plannedFiles, GITIGNORE_LINE };
