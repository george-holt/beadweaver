'use strict';
/**
 * Which tier each tooling test file (scripts/**\/*.test.js) belongs to (bw-qhkb.3). The sorted lists are
 * scripts/script-test-tiers.json: `unit` files start no process and run with `npm test`; `integration` files start
 * git, bd, node or another process and run with `npm run test:scripts`. Every file is in exactly one list; the test
 * the "script tiers" tests in scripts/repo-rules.test.js compare both lists with `git ls-files`.
 */
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const TIERS_FILE = path.join(__dirname, 'script-test-tiers.json');

/** Every scripts/**\/*.test.js on disk, repo-relative with forward slashes, sorted. */
function listedFiles(dir = __dirname) {
  const walk = (d) =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(d, e.name);
      if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p);
      return e.name.endsWith('.test.js') ? [p] : [];
    });
  return walk(dir)
    .map((p) => path.relative(REPO_ROOT, p).split(path.sep).join('/'))
    .sort();
}

/** The two lists, repo-relative. A missing file means nothing is sorted yet: every file counts as integration. */
function readTiers(file = TIERS_FILE) {
  if (!fs.existsSync(file)) return { unit: [], integration: listedFiles() };
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { unit: j.unit ?? [], integration: j.integration ?? [] };
}

module.exports = { listedFiles, readTiers, TIERS_FILE, REPO_ROOT };
