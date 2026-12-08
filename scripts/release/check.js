#!/usr/bin/env node
'use strict';

/*
 * The release check (bw-egej.12; docs/design/release-check.md).
 *
 *   node scripts/release/check.js [--json]      (npm run release:check)
 *
 * One command that says whether a release is allowed and names every reason it is not. Seven checks, each a
 * pass or a fail with its reason; none stops the others, so the output lists every blocker at once. Exit 0 only
 * when all pass. The release command (bw-0mc) runs this first and refuses on a non-zero exit.
 *
 * Every outside fact comes through `deps` so the unit tests feed fixtures; `realDeps()` is the one place that
 * touches bd, gh, npm and the disk.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const cleanWindows = require('../clean-windows/lib');

const ROOT = path.resolve(__dirname, '..', '..');

/** The four epics the release bar names; bd cannot make a task depend on an epic, so the check reads them. */
const EPICS = ['bw-thax', 'bw-qazu', 'bw-uevc', 'bw-pbpt'];
/** The bead that holds the outside trial's recorded outcome (its metadata `trial_result`). */
const TRIAL_BEAD = 'bw-egej.13';
const TRIAL_PASS = 'reached-merged-bead';
/** The public repo the user made a release prerequisite. */
const REPO = 'george-holt/beadweaver';
/** The npm script bw-egej.3 adds for the shipped-code network scan. */
const NETWORK_SCRIPT = 'check:network';

const result = (id, label, pass, reason) => ({ id, label, pass, reason });

/** Epics closed. `status(id)` returns the bead's status string, or undefined when bd cannot show it. */
function checkEpics(deps) {
  const open = [];
  for (const id of EPICS) {
    const s = deps.beadStatus(id);
    if (s !== 'closed') open.push(`${id} is ${s ?? 'unreadable'}`);
  }
  return open.length
    ? result('epics', 'epics closed', false, `not closed: ${open.join(', ')}`)
    : result('epics', 'epics closed', true, `${EPICS.join(', ')} are closed`);
}

/** A breach's threshold is `{max|min, reason}` in breaches.json; a bare number is accepted too. */
const limitOf = (t) => (t && typeof t === 'object' ? (t.max ?? t.min) : t);

/** No latency breach in the health check's saved result (`breaches.json`; absent file = never checked = fail). */
function checkHealth(deps) {
  const file = deps.readBreaches();
  if (!file) return result('health', 'health check: no latency breach', false, 'no breaches.json: the health check has not run (npm run metrics)');
  const latency = (file.breaches || []).filter((b) => String(b.metric).startsWith('latency.'));
  if (latency.length) {
    return result('health', 'health check: no latency breach', false, `latency breaches: ${latency.map((b) => `${b.metric} ${Math.round(b.value)} (limit ${limitOf(b.threshold)})`).join('; ')}`);
  }
  return result('health', 'health check: no latency breach', true, `checked ${file.as_of ?? 'at an unknown time'}, no latency breach`);
}

/** Clean Windows install ran and passed on the current version (`readCleanInstall()` gives `{version, result, at}`, mapped from the runner's last-run.json). */
function checkCleanInstall(deps) {
  const r = deps.readCleanInstall();
  const label = 'clean Windows install passed on this version';
  if (!r) return result('clean-install', label, false, 'no clean-install result saved: run the Windows Sandbox install');
  if (r.version !== deps.version) return result('clean-install', label, false, `last run was version ${r.version}, this is ${deps.version}`);
  if (r.result !== 'pass') return result('clean-install', label, false, `last run on ${deps.version} (${r.at ?? 'unknown time'}) did not pass: ${r.result}`);
  return result('clean-install', label, true, `passed on ${deps.version} at ${r.at ?? 'an unknown time'}`);
}

/** Outside trial outcome recorded on bw-egej.13 as metadata `trial_result`. */
function checkTrial(deps) {
  const label = 'outside trial result recorded';
  const v = deps.beadMetadata(TRIAL_BEAD, 'trial_result');
  if (!v) return result('trial', label, false, `no trial_result on ${TRIAL_BEAD}: record it with bd update ${TRIAL_BEAD} --set-metadata trial_result=${TRIAL_PASS}`);
  if (v !== TRIAL_PASS) return result('trial', label, false, `trial_result on ${TRIAL_BEAD} is "${v}", not "${TRIAL_PASS}"`);
  return result('trial', label, true, `${TRIAL_BEAD} records ${v}`);
}

/** The public repo exists and is public. `repoVisibility()` returns 'PUBLIC', 'PRIVATE', ... or undefined (missing / gh failed). */
function checkRepo(deps) {
  const label = 'public repo exists and is public';
  const v = deps.repoVisibility();
  if (v === undefined) return result('repo', label, false, `${REPO} not found or gh could not read it`);
  if (String(v).toUpperCase() !== 'PUBLIC') return result('repo', label, false, `${REPO} is ${String(v).toLowerCase()}`);
  return result('repo', label, true, `${REPO} is public`);
}

/** CHANGELOG.md has a heading for the version (`## 0.1.0`, `## [0.1.0]`, optionally followed by a date). */
function checkChangelog(deps) {
  const label = 'changelog has an entry for the version';
  const text = deps.readChangelog();
  if (text === undefined) return result('changelog', label, false, 'CHANGELOG.md does not exist');
  const esc = deps.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!new RegExp(`^##\\s+\\[?v?${esc}\\]?(\\s|$)`, 'm').test(text)) return result('changelog', label, false, `CHANGELOG.md has no "## ${deps.version}" entry`);
  return result('changelog', label, true, `CHANGELOG.md has an entry for ${deps.version}`);
}

/** The network check (bw-egej.3) passes: `network()` returns `{ran, exit}`; ran false = the script is not there. */
function checkNetwork(deps) {
  const label = 'network check passes';
  const r = deps.network();
  if (!r.ran) return result('network', label, false, `npm script ${NETWORK_SCRIPT} does not exist yet`);
  if (r.exit !== 0) return result('network', label, false, `npm run ${NETWORK_SCRIPT} exited ${r.exit}`);
  return result('network', label, true, `npm run ${NETWORK_SCRIPT} exited 0`);
}

/** Runs every check, in this order, each isolated: a throwing check becomes that check's fail. */
function runChecks(deps) {
  const checks = [checkEpics, checkHealth, checkCleanInstall, checkTrial, checkRepo, checkChangelog, checkNetwork];
  const results = checks.map((fn) => {
    try {
      return fn(deps);
    } catch (e) {
      return result(fn.name.replace(/^check/, '').toLowerCase(), fn.name, false, `check threw: ${e && e.message ? e.message : e}`);
    }
  });
  return { allowed: results.every((r) => r.pass), results };
}

/** Plain text: failures first, each with its reason, then passes; the last line is the verdict. */
function format({ allowed, results }) {
  const line = (r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.label}: ${r.reason}`;
  const out = [...results.filter((r) => !r.pass), ...results.filter((r) => r.pass)].map(line);
  const blockers = results.filter((r) => !r.pass).length;
  out.push(allowed ? 'RELEASE ALLOWED' : `RELEASE NOT ALLOWED: ${blockers} blocker${blockers === 1 ? '' : 's'}`);
  return out.join('\n');
}

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: 120000, shell: process.platform === 'win32', ...opts }); // bd and npm are .cmd shims on Windows; every argument here is a fixed literal or a bead id
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function realDeps() {
  const home = process.env.BEADWEAVER_HOME || path.join(os.homedir(), '.beadweaver');
  const pkg = readJson(path.join(ROOT, 'package.json'));
  const showBead = (id) => {
    const r = run('bd', ['show', id, '--json']);
    if (r.status !== 0) return undefined;
    try {
      const j = JSON.parse(r.stdout);
      return Array.isArray(j) ? j[0] : j;
    } catch {
      return undefined;
    }
  };
  return {
    version: pkg.version,
    beadStatus: (id) => showBead(id)?.status,
    beadMetadata: (id, key) => showBead(id)?.metadata?.[key],
    readBreaches: () => readJson(path.join(home, 'metrics', 'breaches.json')),
    // The sandbox runner's own record (scripts/clean-windows/lib.js writeLastRun: {at, passed, version}), mapped to the check's shape.
    readCleanInstall: () => {
      const last = cleanWindows.readLastRun(cleanWindows.keepDir());
      return last && { version: last.version, result: last.passed ? 'pass' : 'fail', at: last.at };
    },
    repoVisibility: () => {
      const r = run('gh', ['repo', 'view', REPO, '--json', 'visibility']);
      if (r.status !== 0) return undefined;
      try {
        return JSON.parse(r.stdout).visibility;
      } catch {
        return undefined;
      }
    },
    readChangelog: () => {
      try {
        return fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
      } catch {
        return undefined;
      }
    },
    network: () => {
      if (!pkg.scripts || !pkg.scripts[NETWORK_SCRIPT]) return { ran: false };
      return { ran: true, exit: run('npm', ['run', '--silent', NETWORK_SCRIPT]).status ?? 1 };
    },
  };
}

if (require.main === module) {
  const report = runChecks(realDeps());
  console.log(process.argv.includes('--json') ? JSON.stringify(report, null, 2) : format(report));
  process.exit(report.allowed ? 0 : 1);
}

module.exports = { runChecks, format, realDeps, EPICS, TRIAL_BEAD, TRIAL_PASS, NETWORK_SCRIPT };
