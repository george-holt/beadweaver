'use strict';

/*
 * The test-integrity rule, in one place (bw-kakc): a removed test file or test, or a new skip marker, needs a
 * tests_touched entry. verify (src/dispatch/verify.ts) and handoff.js (before it writes anything) both call
 * integrityProblems, so a session sees the verdict verify will give, in the same words, before it hands off.
 *
 * Matching rule (stated in every failure, because it used to be guessed):
 *  - a deleted or edited test FILE is named by its path, or its path's tail (`dir/file.test.ts`);
 *  - a removed TEST is named by its file path, or by its name: the entry and the name match when either contains
 *    the other, ignoring case, so an entry that carries extra text still matches;
 *  - an entry naming a removed SUITE (describe/suite) covers every test removed from that same file.
 */

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/i;
const SKIP_MARKER = /\b(?:describe|it|test|suite)\.skip\b|\b(?:xit|xdescribe)\s*\(/;
const ONLY_MARKER = /\b(?:describe|it|test|suite)\.only\b|\b(?:fit|fdescribe)\s*\(/;
/** A test or suite declaration: `test('name'`, `it("name"`, `suite(\`name\``; the name is group 2. */
const TEST_DECLARATION = /\b(?:test|it|suite|describe)\s*\(\s*(['"`])((?:\\.|(?!\1).)+)\1/;
const SUITE_DECLARATION = /\b(?:suite|describe)\s*\(\s*(['"`])((?:\\.|(?!\1).)+)\1/;

const norm = (p) => String(p).replace(/\\/g, '/').toLowerCase();

function testNameOf(line) {
  const m = TEST_DECLARATION.exec(line);
  return m ? m[2] : undefined;
}

function suiteNameOf(line) {
  const m = SUITE_DECLARATION.exec(line);
  return m ? m[2] : undefined;
}

/** The sentence every test-integrity failure ends with: the rule, and an entry that satisfies it. */
function ruleText(example) {
  return (
    'Rule: a tests_touched entry {"test","reason"} names a deleted file by its path (or the tail of it), and a removed test ' +
    'by its file path or its name (it matches when the entry and the name contain one another, case ignored), and an entry naming a ' +
    `removed suite covers every test removed from that file. Example: ${JSON.stringify(example)}`
  );
}

/**
 * bw-veex: tests removed from a file that stays, that no tests_touched entry matches. A name declared again in the added
 * lines was edited or moved. These (and only these: never a deleted file, never a skip/only marker) are what verify may hand
 * to an independent judge (bw-xrxu).
 * @param {{changed: {path: string, status: string}[], added: {path: string, text: string}[],
 *   removed?: {path: string, text: string}[], touched: {test: string, reason: string}[]}} input
 * @returns {{path: string, name: string}[]}
 */
function unmatchedRemovals({ changed, added, removed = [], touched }) {
  const live = touched.filter((t) => t.reason !== '' && t.test !== '');
  const declared = (path) => live.some((t) => norm(path) === norm(t.test) || norm(path).endsWith('/' + norm(t.test)));
  const matchesName = (name) => live.some((t) => norm(name).includes(norm(t.test)) || norm(t.test).includes(norm(name)));
  const deleted = new Set(changed.filter((f) => f.status === 'deleted').map((f) => f.path));
  const readded = new Set(added.map((l) => testNameOf(l.text)).filter((n) => n !== undefined));
  const suitesRemovedIn = new Map();
  for (const l of removed) {
    const s = TEST_FILE.test(l.path) ? suiteNameOf(l.text) : undefined;
    if (s !== undefined) suitesRemovedIn.set(l.path, [...(suitesRemovedIn.get(l.path) || []), s]);
  }
  const suiteCovered = (path) => (suitesRemovedIn.get(path) || []).some(matchesName);
  const out = [];
  const dropped = new Set();
  for (const l of removed) {
    const name = TEST_FILE.test(l.path) && !deleted.has(l.path) ? testNameOf(l.text) : undefined;
    const key = `${l.path}\0${name}`;
    if (name === undefined || readded.has(name) || dropped.has(key)) continue;
    if (declared(l.path) || matchesName(name) || suiteCovered(l.path)) continue;
    dropped.add(key);
    out.push({ path: l.path, name });
  }
  return out;
}

/**
 * @param {{changed: {path: string, status: string}[], added: {path: string, text: string}[],
 *   removed?: {path: string, text: string}[], touched: {test: string, reason: string}[],
 *   accepted?: {path: string, name: string}[]}} input
 * @returns {string[]} one problem per line of trouble; empty means the change passes
 */
function integrityProblems({ changed, added, removed = [], touched, accepted = [] }) {
  const live = touched.filter((t) => t.reason !== '' && t.test !== '');
  const declared = (path) => live.some((t) => norm(path) === norm(t.test) || norm(path).endsWith('/' + norm(t.test)));
  const problems = [];
  const examples = [];
  for (const t of touched) {
    if (t.reason === '') problems.push(`tests_touched entry ${t.test || '(unnamed)'} has no reason`);
  }
  for (const f of changed) {
    if (f.status === 'deleted' && TEST_FILE.test(f.path) && !declared(f.path)) {
      problems.push(`${f.path} deleted without a tests_touched entry`);
      examples.push({ test: f.path, reason: 'why the file goes (the rule it encoded)' });
    }
  }
  // `accepted` (bw-xrxu): removals an independent judge found legitimate, by {path, name}; only these are skipped.
  const isAccepted = (r) => accepted.some((a) => a.path === r.path && a.name === r.name);
  for (const r of unmatchedRemovals({ changed, added, removed, touched })) {
    if (isAccepted(r)) continue;
    problems.push(`${r.path}: test "${r.name}" removed without a tests_touched entry (name the test and the rule it encoded)`);
    examples.push({ test: r.name, reason: 'the rule it encoded, and why removing it is intended' });
  }
  const flagged = new Set();
  for (const l of added) {
    if (!TEST_FILE.test(l.path)) continue;
    if (ONLY_MARKER.test(l.text) && !flagged.has(`only ${l.path}`)) {
      flagged.add(`only ${l.path}`);
      problems.push(`${l.path} adds a skip/only marker (.only silently disables the rest of the suite; never allowed)`);
    } else if (SKIP_MARKER.test(l.text) && !declared(l.path) && !flagged.has(`skip ${l.path}`)) {
      flagged.add(`skip ${l.path}`);
      problems.push(`${l.path} adds a skip/only marker without a tests_touched entry`);
      examples.push({ test: l.path, reason: 'why the test is skipped and when it returns' });
    }
  }
  if (examples.length > 0) problems.push(ruleText(examples[0]));
  return problems;
}

/** Parses `git diff -U0 --no-renames` output into added and removed lines. */
function parseDiff(out) {
  const added = [];
  const removed = [];
  let from;
  let to;
  for (const l of out.split(/\r?\n/)) {
    if (l.startsWith('--- ')) from = l === '--- /dev/null' ? undefined : l.slice(6);
    else if (l.startsWith('+++ ')) to = l === '+++ /dev/null' ? undefined : l.slice(6);
    else if (l.startsWith('+') && to !== undefined) added.push({ path: to, text: l.slice(1) });
    else if (l.startsWith('-') && from !== undefined) removed.push({ path: from, text: l.slice(1) });
  }
  return { added, removed };
}

const STATUS = { A: 'added', D: 'deleted', M: 'modified' };

/** The branch's diff against `base`, in the shape integrityProblems takes; `git(...args)` returns stdout or throws. */
function readChange(git, ref) {
  // bw-ksjc (bw-ajvf): diff against where the branch left `ref`, not `ref` itself. A tree diff against a `ref` that moved on
  // reads every test main added since the branch point as removed by the branch.
  // The integration ref (refs/beadweaver/main) runs ahead of the local main, and a branch that merged it holds main's own
  // changes: the later of the two merge-bases is where the branch's own work starts.
  const mergeBase = (r) => {
    try {
      return String(git('merge-base', r, 'HEAD')).trim();
    } catch {
      return '';
    }
  };
  let base = mergeBase(ref) || ref;
  const viaIntegration = mergeBase('refs/beadweaver/main');
  if (viaIntegration && viaIntegration !== base) {
    try {
      git('merge-base', '--is-ancestor', base, viaIntegration); // throws unless base is an ancestor: viaIntegration is later
      base = viaIntegration;
    } catch {
      // the integration ref's base is not later: keep the one from `ref`
    }
  }
  const parts = git('diff', '--name-status', '--no-renames', '-z', base).split('\0').filter(Boolean);
  const changed = [];
  for (let i = 0; i + 1 < parts.length; i += 2) changed.push({ path: parts[i + 1], status: STATUS[parts[i][0]] || 'modified' });
  return { changed, ...parseDiff(git('diff', '-U0', '--no-renames', '--no-color', base)) };
}

const REMOVAL_WORDS = /\b(remov(?:e|es|ed|ing|al)|replac(?:e|es|ed|ing)|delet(?:e|es|ed|ing)|drop(?:s|ped|ping)?|retir(?:e|es|ed|ing)|rip(?:s|ped)? out)\b/i;

/**
 * bw-kakc: at claim, a bead whose title or description removes or replaces something is told which test files
 * mention the identifiers it names (backticked words and CamelCase / camelCase tokens), since those tests will fail
 * or need a tests_touched entry. `files` is [{path, text}] of the repo's test files; returns a warning or ''.
 */
function removalWarning(bead, files) {
  const text = `${bead.title || ''}\n${bead.description || ''}`;
  if (!REMOVAL_WORDS.test(`${bead.title || ''}\n${String(bead.description || '').slice(0, 600)}`)) return '';
  const ids = new Set();
  for (const m of text.matchAll(/`([A-Za-z_][\w.-]{3,})`/g)) ids.add(m[1]);
  for (const m of text.matchAll(/\b([a-z]+[A-Z]\w*|[A-Z][a-z]+[A-Z]\w*)\b/g)) ids.add(m[1]);
  if (ids.size === 0) return '';
  const hits = [];
  for (const f of files) {
    const found = [...ids].filter((id) => f.text.includes(id));
    if (found.length > 0) hits.push(`${f.path} (${found.slice(0, 3).join(', ')})`);
  }
  if (hits.length === 0) return '';
  return (
    'This bead removes or replaces something. Tests that mention what it names will fail or go: ' +
    `${hits.slice(0, 12).join('; ')}. Removing one needs a tests_touched entry at handoff; run \`node scripts/dispatch/handoff.js\` early: it ` +
    'checks the removal locally and prints the exact entries expected.'
  );
}

module.exports = { integrityProblems, unmatchedRemovals, testNameOf, suiteNameOf, parseDiff, readChange, removalWarning, ruleText, TEST_FILE };
