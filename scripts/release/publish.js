#!/usr/bin/env node
'use strict';

/*
 * The release command (bw-0mc; docs/design/release.md).
 *
 *   npm run release              publish, for real: the user runs this on the user's machine
 *   npm run release -- --dry-run everything except publishing (what tests and agents use)
 *
 * Steps, in order: tokens in the environment (VSCE_PAT, OVSX_PAT), the release check (bw-egej.12), package the
 * one universal .vsix, validate its manifest for both stores, publish to the VS Code Marketplace and then Open VSX.
 * A real run refuses at the first failed gate and has packaged and published nothing. A dry run runs every step
 * but publishing, reports every failure, and exits 1 on any of them, so it shows what a real run would refuse.
 *
 * No token is read from a file or stored anywhere: they come from the environment, and only the two publish
 * children receive them. Agents never run this for real (the forbidden-actions guard denies publishing).
 * Every outside effect goes through `deps` so the unit tests publish nothing.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const PUBLISHER = 'george-holt';
/** vsce reads VSCE_PAT and ovsx reads OVSX_PAT from the environment themselves, so neither ever sits on a command line. */
const TOKENS = ['VSCE_PAT', 'OVSX_PAT'];

const step = (id, label, pass, reason) => ({ id, label, pass, reason });

function checkTokens(deps) {
  const missing = TOKENS.filter((t) => !deps.env[t]);
  return missing.length
    ? step('tokens', 'tokens in the environment', false, `missing ${missing.join(' and ')}: set ${missing.join(' and ')} (the user creates the publisher accounts and tokens)`)
    : step('tokens', 'tokens in the environment', true, `${TOKENS.join(' and ')} are set`);
}

/** What both stores need from the manifest, checked offline. Preview is vsce's `preview` field. */
function validateMarketplace(m) {
  const bad = [];
  if (m.private) bad.push('package.json is still private');
  if (m.publisher !== PUBLISHER) bad.push(`publisher is "${m.publisher}", not ${PUBLISHER}`);
  if (m.preview !== true) bad.push('not marked Preview ("preview": true)');
  return bad.length ? step('validate-marketplace', 'VS Code Marketplace manifest', false, bad.join('; ')) : step('validate-marketplace', 'VS Code Marketplace manifest', true, `${m.publisher}.${m.name}@${m.version}, Preview`);
}
function validateOpenVsx(m) {
  const bad = [];
  if (m.private) bad.push('package.json is still private');
  if (m.publisher !== PUBLISHER) bad.push(`namespace "${m.publisher}" is not ${PUBLISHER}`);
  if (!m.license) bad.push('no license (Open VSX wants one)');
  if (!/^\d+\.\d+\.\d+$/.test(m.version || '')) bad.push(`version "${m.version}" is not plain major.minor.patch`);
  return bad.length ? step('validate-openvsx', 'Open VSX manifest', false, bad.join('; ')) : step('validate-openvsx', 'Open VSX manifest', true, `namespace ${m.publisher}, license ${m.license}, version ${m.version}`);
}

function release(deps, { dryRun }) {
  const steps = [];
  const refuse = () => ({ ok: false, dryRun, version: deps.manifest.version, steps });
  const gate = (s) => {
    steps.push(s);
    return s.pass || dryRun; // a dry run carries on past a failed gate so it reports everything
  };

  if (!gate(checkTokens(deps))) return refuse();

  const c = deps.releaseCheck();
  if (!gate(step('release-check', 'release check', c.exit === 0, c.exit === 0 ? 'RELEASE ALLOWED' : `refused:\n${c.output.trim()}`))) return refuse();

  const p = deps.package();
  const built = p.exit === 0 && deps.vsixExists();
  steps.push(step('package', 'package the .vsix', built, built ? deps.vsixPath : p.exit !== 0 ? `packaging exited ${p.exit}` : `${deps.vsixPath} was not produced`));
  if (!built) return refuse();

  steps.push(validateMarketplace(deps.manifest), validateOpenVsx(deps.manifest));
  if (steps.some((s) => !s.pass)) return refuse();

  if (dryRun) return { ok: true, dryRun, version: deps.manifest.version, steps };

  const mp = deps.publishMarketplace(deps.vsixPath);
  steps.push(step('publish-marketplace', 'publish to the VS Code Marketplace', mp.exit === 0, mp.exit === 0 ? 'published' : `vsce exited ${mp.exit}; nothing was published to Open VSX`));
  if (mp.exit !== 0) return refuse();

  const ov = deps.publishOpenVsx(deps.vsixPath);
  steps.push(step('publish-openvsx', 'publish to Open VSX', ov.exit === 0, ov.exit === 0 ? 'published' : `ovsx exited ${ov.exit}; ${deps.manifest.version} is already published to the VS Code Marketplace`));
  return ov.exit === 0 ? { ok: true, dryRun, version: deps.manifest.version, steps } : refuse();
}

function format(r) {
  const out = r.steps.map((s) => `${s.pass ? 'PASS' : 'FAIL'}  ${s.label}: ${s.reason}`);
  if (r.ok) out.push(r.dryRun ? 'DRY RUN OK: nothing was published' : `PUBLISHED ${r.version} to the VS Code Marketplace and Open VSX`);
  else out.push(r.dryRun ? 'DRY RUN REFUSED: nothing was published' : 'RELEASE REFUSED');
  return out.join('\n');
}

function realDeps() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const vsixPath = path.join(ROOT, 'out', 'release', `${manifest.name}-${manifest.version}.vsix`);
  // npm and the .bin shims are .cmd files on Windows; every argument is a fixed literal or a path built above
  const run = (cmd, args, extra = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32', ...extra });
  const bin = (name) => path.join(ROOT, 'node_modules', '.bin', name);
  const loud = { stdio: 'inherit' };
  return {
    env: process.env,
    manifest,
    vsixPath,
    releaseCheck: () => {
      const r = run('node', [path.join(__dirname, 'check.js')]);
      return { exit: r.status ?? 1, output: `${r.stdout || ''}${r.stderr || ''}` };
    },
    package: () => {
      fs.mkdirSync(path.dirname(vsixPath), { recursive: true });
      return { exit: run('npm', ['run', 'package', '--', '--out', vsixPath], loud).status ?? 1 };
    },
    vsixExists: () => fs.existsSync(vsixPath),
    publishMarketplace: (file) => ({ exit: run(bin('vsce'), ['publish', '--packagePath', file], loud).status ?? 1 }),
    publishOpenVsx: (file) => ({ exit: run('npx', ['--yes', 'ovsx', 'publish', file], loud).status ?? 1 }),
  };
}

if (require.main === module) {
  const r = release(realDeps(), { dryRun: process.argv.includes('--dry-run') });
  console.log(format(r));
  process.exit(r.ok ? 0 : 1);
}

module.exports = { release, format, realDeps, TOKENS, PUBLISHER };
