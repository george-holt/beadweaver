#!/usr/bin/env node
'use strict';

/*
 * Idempotently prepares the Python environment demo narration renders in (bw-dsnw): a venv outside
 * this repo, at <BEADWEAVER_HOME>/tts-venv (BEADWEAVER_HOME defaults to ~/.beadweaver, the same home
 * src/settings/projectSettings.ts keeps per-project settings under), with scripts/demo/tts/requirements.txt
 * installed into it, plus espeak-ng on PATH (installed via winget if missing). Safe to rerun: a second
 * run with nothing changed reinstalls nothing. scripts/demo/run-narrate.js refuses to render with a
 * pointer to this command when the venv is missing.
 *
 *   npm run demo:tts-setup
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { findTool } = require('./recorder');

function beadweaverHome() {
  const set = process.env.BEADWEAVER_HOME;
  return set && set !== '' ? set : path.join(os.homedir(), '.beadweaver');
}

const REQUIREMENTS_FILE = path.join(__dirname, 'tts', 'requirements.txt');

/** <BEADWEAVER_HOME>/tts-venv, read fresh each call so a test (or a later caller) can point BEADWEAVER_HOME elsewhere. */
function venvDir() {
  return path.join(beadweaverHome(), 'tts-venv');
}

function venvPython(dir = venvDir()) {
  return process.platform === 'win32' ? path.join(dir, 'Scripts', 'python.exe') : path.join(dir, 'bin', 'python');
}

function installedMarker(dir = venvDir()) {
  return path.join(dir, '.requirements-installed');
}

/** A base Python interpreter to create the venv with (not the venv's own, which doesn't exist yet). */
function findBasePython() {
  for (const candidate of ['py', 'python', 'python3']) {
    if (spawnSync(candidate, ['--version'], { stdio: 'ignore' }).status === 0) return candidate;
  }
  return null;
}

function requirementsHash(text = fs.readFileSync(REQUIREMENTS_FILE, 'utf8')) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function run(cmd, args) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status ?? '(no exit code)'}`);
}

function ensureVenv() {
  const dir = venvDir();
  if (fs.existsSync(venvPython(dir))) {
    console.log(`tts venv: already present at ${dir}`);
    return;
  }
  const base = findBasePython();
  if (!base) throw new Error('no python found on PATH (tried py, python, python3); install Python 3.10+ first');
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  run(base, ['-m', 'venv', dir]);
}

function ensureRequirements() {
  const dir = venvDir();
  const marker = installedMarker(dir);
  const hash = requirementsHash();
  const installed = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : null;
  if (installed === hash) {
    console.log('tts venv: requirements already installed, nothing to do');
    return;
  }
  run(venvPython(dir), ['-m', 'pip', 'install', '--upgrade', 'pip']);
  run(venvPython(dir), ['-m', 'pip', 'install', '-r', REQUIREMENTS_FILE]);
  fs.writeFileSync(marker, hash);
}

/** espeak-ng is a belt-and-suspenders system install; misaki[en] (kokoro's English g2p) bundles its own
 * copy via espeakng-loader and renders through it fine on its own, so a failed winget install (a locked
 * installer file from some other concurrent install, winget being unavailable, ...) is a warning, not a
 * reason to fail the whole setup -- unlike the venv and its requirements, which narration cannot run
 * without. */
function ensureEspeak() {
  if (findTool('espeak-ng')) {
    console.log('espeak-ng: already available');
    return;
  }
  console.log('espeak-ng not found; installing via winget');
  try {
    run('winget', ['install', '--id', 'eSpeak-NG.eSpeak-NG', '--silent', '--accept-package-agreements', '--accept-source-agreements']);
  } catch (e) {
    console.log(`WARNING: espeak-ng install failed (${e.message}); continuing without it -- kokoro's bundled copy still renders`);
  }
}

function reportCuda() {
  const code = 'import torch\nprint(torch.cuda.is_available())\nprint(torch.cuda.get_device_name(0) if torch.cuda.is_available() else "")';
  const r = spawnSync(venvPython(), ['-c', code], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`torch import failed (exit ${r.status}): ${r.stderr}`);
  const [available, device] = r.stdout.trim().split(/\r?\n/).map((s) => s.trim());
  console.log(`torch.cuda.is_available() = ${available}`);
  if (available === 'True') {
    console.log(`device: ${device}`);
  } else {
    console.log('WARNING: CUDA is unavailable to this venv; narration will render on CPU (slower).');
  }
}

function main() {
  ensureVenv();
  ensureRequirements();
  ensureEspeak();
  reportCuda();
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { beadweaverHome, venvDir, venvPython, requirementsHash, installedMarker, REQUIREMENTS_FILE };
