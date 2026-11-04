#!/usr/bin/env node
/**
 * Prints the honest coverage total after `npm run test:coverage` (bw-jztx.1), from coverage/lcov.info.
 *
 *   node scripts/coverage-summary.js [--lcov <path>] [--run <command...>]
 *
 * `.c8rc.json` sets `all: true`, so a src file no test loads is in lcov.info at 0% and counts in the total
 * instead of dropping out of it; this script names those files. webview/** never runs in the extension host
 * (it runs in a browser frame), so c8 can never cover it: it is listed on its own "Not measured" line and kept
 * out of the total (the human's choice, recorded on bw-jztx.1), rather than counted as 0%.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const WEBVIEW_LABEL = 'Not measured (webview, runs in a browser frame)';

function toRepoPath(file, repoRoot) {
  const rel = path.isAbsolute(file) ? path.relative(repoRoot, file) : file;
  return rel.split(path.sep).join('/');
}

/**
 * lcov text -> [{ file (repo-relative, forward slashes), found, hit }], one per file, from its LF/LH counts.
 * A file written twice is merged line by line (the higher hit count per DA line): c8 --all adds an empty report
 * for every src file, loaded or not, because its loaded-file index holds the bundle (dist/extension.js), not the
 * sources the bundle maps to. On Linux istanbul merges the two copies itself; on Windows they stay apart, since
 * VS Code reports the bundle as `file:///c:/...` and c8 resolves its own walk as `C:\...` (bw-jztx.1).
 */
function parseLcov(text, repoRoot) {
  const byFile = new Map();
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('SF:')) cur = { file: toRepoPath(line.slice(3), repoRoot), found: 0, hit: 0, lines: new Map() };
    else if (cur && line.startsWith('DA:')) {
      const [n, count] = line.slice(3).split(',');
      cur.lines.set(n, Math.max(cur.lines.get(n) || 0, Number(count)));
    } else if (cur && line.startsWith('LF:')) cur.found = Number(line.slice(3));
    else if (cur && line.startsWith('LH:')) cur.hit = Number(line.slice(3));
    else if (cur && line === 'end_of_record') {
      const prev = byFile.get(cur.file);
      byFile.set(cur.file, prev ? mergeRecords(prev, cur) : cur);
      cur = null;
    }
  }
  return [...byFile.values()].map(({ file, found, hit }) => ({ file, found, hit }));
}

function mergeRecords(a, b) {
  if (a.lines.size === 0 || b.lines.size === 0) return a.hit >= b.hit ? a : b;
  const lines = new Map(a.lines);
  for (const [n, count] of b.lines) lines.set(n, Math.max(lines.get(n) || 0, count));
  const hit = [...lines.values()].filter((count) => count > 0).length;
  return { file: a.file, found: lines.size, hit, lines };
}

function isWebview(file) {
  return file === 'webview' || file.startsWith('webview/');
}

/** Total over every non-webview record, the files at 0% (loaded by no test), and the webview files listed apart. */
function summarize(records, webviewFiles) {
  const measured = records.filter((r) => !isWebview(r.file));
  const found = measured.reduce((n, r) => n + r.found, 0);
  const hit = measured.reduce((n, r) => n + r.hit, 0);
  const pct = found === 0 ? 0 : Math.round((hit / found) * 10000) / 100;
  const unloaded = measured.filter((r) => r.found > 0 && r.hit === 0).map((r) => r.file).sort();
  const webview = [...new Set([...webviewFiles, ...records.filter((r) => isWebview(r.file)).map((r) => r.file)])].sort();
  return { total: { found, hit, pct }, unloaded, webview };
}

function fileList(files) {
  return files.map((f) => `\n  ${f}`).join('');
}

function plural(n) {
  return `${n} file${n === 1 ? '' : 's'}`;
}

function formatSummary(s) {
  return [
    `Total: ${s.total.pct.toFixed(2)}% of lines (${s.total.hit}/${s.total.found})`,
    `At 0%, loaded by no test: ${plural(s.unloaded.length)}${fileList(s.unloaded)}`,
    `${WEBVIEW_LABEL}: ${plural(s.webview.length)}${fileList(s.webview)}`,
  ].join('\n');
}

/** webview/**\/*.ts(x) sources, repo-relative and sorted; declaration files are not code. */
function listWebviewFiles(repoRoot) {
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return walk(p);
      return /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [toRepoPath(p, repoRoot)] : [];
    });
  const root = path.join(repoRoot, 'webview');
  return fs.existsSync(root) ? walk(root).sort() : [];
}

/**
 * One canonical spelling per file: `file:///c:/x`, `c:\x` and `C:\x` all name the same file (bw-akht). Drive letter
 * upper-cased, separators native; anything not drive-lettered (Linux paths) comes back unchanged apart from separators.
 */
function normalizeCoveragePath(file) {
  let p = file.replace(/^file:\/\/\/?(?=[A-Za-z]:)/i, '');
  if (/^file:\/\//i.test(p)) p = decodeURIComponent(p.replace(/^file:\/\//i, ''));
  else if (p !== file) p = decodeURIComponent(p);
  p = p.replace(/^([a-z]):/, (_, d) => `${d.toUpperCase()}:`);
  return path.normalize(p);
}

/**
 * c8's coverage-final.json (istanbul format, keyed by path) -> an istanbul CoverageMap with one entry per file.
 * c8 --all writes an empty entry per src file alongside the real one; on Windows the two keys differ only by drive
 * letter case / `file:///` form, so c8's own reporters list each file twice and halve the total (bw-akht). Merging
 * under a normalised key is what istanbul does for identical keys on Linux.
 */
function mergeCoverageJson(json) {
  const libCoverage = require('istanbul-lib-coverage');
  const map = libCoverage.createCoverageMap({});
  for (const data of Object.values(json)) {
    const file = normalizeCoveragePath(data.path);
    map.merge({ [file]: { ...data, path: file } });
  }
  return map;
}

/** Writes html + lcov.info (and nothing to the console) for a merged CoverageMap into dir. */
function writeReports(map, dir) {
  const libReport = require('istanbul-lib-report');
  const reports = require('istanbul-reports');
  const context = libReport.createContext({ dir, coverageMap: map, defaultSummarizer: 'pkg' });
  for (const name of ['html', 'lcovonly']) reports.create(name).execute(context);
}

module.exports = { parseLcov, summarize, formatSummary, listWebviewFiles, normalizeCoveragePath, mergeCoverageJson, writeReports };

if (require.main === module) {
  const repoRoot = path.join(__dirname, '..');
  const argv = process.argv.slice(2);
  const runAt = argv.indexOf('--run');
  const run = runAt === -1 ? [] : argv.splice(runAt).slice(1);
  const lcovAt = argv.indexOf('--lcov');
  const lcovPath = lcovAt === -1 ? path.join(repoRoot, 'coverage', 'lcov.info') : argv[lcovAt + 1];
  // --run <command...>: run the suite first, then summarize whatever it left, exiting with the suite's own code --
  // a red suite (`&&` would skip this step) still gets its total printed.
  let status = 0;
  if (run.length) {
    const [cmd, ...args] = run;
    const r = spawnSync(cmd === 'node' ? process.execPath : cmd, args, { stdio: 'inherit', shell: cmd !== 'node' && process.platform === 'win32' });
    status = r.status === null ? 1 : r.status;
  }
  // --report: c8 wrote only coverage-final.json (.c8rc.json reporter ["json"]); turn it into the merged html and
  // lcov.info here, so neither lists a Windows file twice. Skipped (with a note) if the suite left no json.
  if (argv.includes('--report')) {
    const jsonPath = path.join(path.dirname(lcovPath), 'coverage-final.json');
    if (fs.existsSync(jsonPath)) {
      writeReports(mergeCoverageJson(JSON.parse(fs.readFileSync(jsonPath, 'utf8'))), path.dirname(lcovPath));
    } else {
      console.error(`coverage-summary: ${jsonPath} not found; no report written`);
    }
  }
  if (!fs.existsSync(lcovPath)) {
    console.error(`coverage-summary: ${lcovPath} not found; run npm run test:coverage first`);
    process.exit(status || 1);
  }
  const s = summarize(parseLcov(fs.readFileSync(lcovPath, 'utf8'), repoRoot), listWebviewFiles(repoRoot));
  console.log(formatSummary(s));
  process.exit(status);
}
