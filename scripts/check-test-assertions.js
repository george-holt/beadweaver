#!/usr/bin/env node
'use strict';
/**
 * Assertion lint (bw-jztx.2): every `test(...)` / `it(...)` body must contain an assertion. A test
 * that only runs code and checks nothing passes whatever the code does -- a green result at Merge
 * that proves nothing. Parsed with the TypeScript compiler (not brace counting: the 2026-10-26
 * scan miscounted regex literals containing braces).
 *
 *   node scripts/check-test-assertions.js [dir]   (default dir: src/test)
 *
 * What counts as an assertion, anywhere inside the test body (nested callbacks included):
 *   - a call whose callee is, or ends in, a name starting with `assert` or `expect`
 *     (`assert.ok(...)`, `assert(...)`, `expect(...)`, `assertNoLeaks(...)`, `t.assert.equal(...)`);
 *   - a `throw` statement (the test fails itself on a condition it checks);
 *   - a call to a function declared in the same file whose own body contains one of the above
 *     (resolved by name, transitively), or to an imported name starting with `assert`/`expect`.
 * A test whose whole point is that its body does not throw carries the marker comment
 * `// asserts: does not throw` inside its body.
 *
 * Exits non-zero and prints one line per assertion-free test if any are found.
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const MARKER = /\/\/\s*asserts:\s*does not throw/;
const TEST_CALLEES = new Set(['test', 'it']);
const TEST_MODIFIERS = new Set(['only', 'skip', 'todo']);
const ASSERTION_NAME = /^(assert|expect)/;

function listTests(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listTests(p));
    else if (e.isFile() && /\.(test|contract)\.[jt]s$/.test(e.name)) out.push(p);
  }
  return out;
}

/** The rightmost name of a callee: `assert.strict.equal` -> `equal`, `foo` -> `foo`. */
function calleeNames(expr) {
  const names = [];
  let e = expr;
  for (;;) {
    if (ts.isIdentifier(e)) { names.push(e.text); break; }
    if (ts.isPropertyAccessExpression(e)) { names.push(e.name.text); e = e.expression; continue; }
    if (ts.isElementAccessExpression(e) || ts.isCallExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) {
      e = e.expression;
      continue;
    }
    break;
  }
  return names; // rightmost first, root last
}

/** `test`/`it`, `test.only`, `it.skip` -- but not `foo.test(...)` (e.g. a RegExp's `.test`). */
function isTestCall(node) {
  if (!ts.isCallExpression(node)) return false;
  const c = node.expression;
  if (ts.isIdentifier(c)) return TEST_CALLEES.has(c.text);
  if (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression)) {
    return TEST_CALLEES.has(c.expression.text) && TEST_MODIFIERS.has(c.name.text);
  }
  return false;
}

function testBody(call) {
  for (let i = call.arguments.length - 1; i >= 0; i--) {
    const a = call.arguments[i];
    if (ts.isFunctionExpression(a) || ts.isArrowFunction(a)) return a;
  }
  return undefined;
}

function testName(call, sf) {
  const first = call.arguments[0];
  if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) return first.text;
  return first ? first.getText(sf) : '(unnamed)';
}

/** Named functions declared anywhere in the file: `function f() {}` and `const f = () => {}`. */
function collectFunctions(sf) {
  const fns = new Map();
  const visit = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) fns.set(node.name.text, node.body);
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
      && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      fns.set(node.name.text, node.initializer.body);
    } else if (ts.isMethodDeclaration(node) && node.body && ts.isIdentifier(node.name)) fns.set(node.name.text, node.body);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return fns;
}

function makeAsserts(sf) {
  const fns = collectFunctions(sf);
  const memo = new Map();
  /** Whether `node`'s subtree asserts; calls to same-file helpers are followed into their bodies. */
  const asserts = (node) => {
    let found = false;
    const visit = (n, nested) => {
      if (found) return;
      // A throw inside a nested function is usually a stub simulating a failure, not a check.
      if (ts.isThrowStatement(n) && !nested) { found = true; return; }
      if (ts.isCallExpression(n)) {
        const names = calleeNames(n.expression);
        if (names.some((name) => ASSERTION_NAME.test(name))) { found = true; return; }
        if (ts.isIdentifier(n.expression) && helperAsserts(n.expression.text)) { found = true; return; }
      }
      const inner = nested || ts.isFunctionLike(n);
      ts.forEachChild(n, (c) => visit(c, inner));
    };
    // The root may itself be the test's (or helper's) function: its own body is not nested.
    ts.forEachChild(node, (c) => visit(c, false));
    return found;
  };
  const helperAsserts = (name) => {
    if (memo.has(name)) return memo.get(name);
    const body = fns.get(name);
    if (!body) return false;
    memo.set(name, false); // guards recursion
    const r = asserts(body);
    memo.set(name, r);
    return r;
  };
  return asserts;
}

function scanSource(file, content) {
  const kind = /\.js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, kind);
  const asserts = makeAsserts(sf);
  const violations = [];
  const visit = (node) => {
    if (isTestCall(node)) {
      const body = testBody(node);
      if (body && !MARKER.test(body.getFullText(sf)) && !asserts(body)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        violations.push({ file, line: line + 1, name: testName(node, sf) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

function main() {
  const root = process.argv[2] || 'src/test';
  const files = listTests(root);
  const violations = [];
  for (const file of files) violations.push(...scanSource(file, fs.readFileSync(file, 'utf8')));
  if (violations.length > 0) {
    for (const v of violations) console.log(`${v.file}:${v.line}: ${v.name} (no assertion; add one, or "// asserts: does not throw" if not throwing is the check)`);
    console.log(`\n${violations.length} assertion-free test(s) across ${files.length} file(s) under ${root}/`);
    process.exit(1);
  }
  console.log(`0 assertion-free tests across ${files.length} file(s) under ${root}/`);
}

module.exports = { MARKER, scanSource, listTests };

if (require.main === module) main();
