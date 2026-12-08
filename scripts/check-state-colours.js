#!/usr/bin/env node
'use strict';
/**
 * State-colour lint (bw-hfze.7): webview/, src/views/ and the presentation tables in src/dispatch/model/ may use a
 * state-family VS Code theme colour (charts.*, testing.*, editorWarning.*, editorError.*, editorInfo.*, errorForeground,
 * disabledForeground, a status-bar warning/error, the notification and problems icons) only when it is a row of the
 * "State colours" table, `STATE_COLOURS` in src/dispatch/model/stateColours.ts (printed in docs/design/conventions.md).
 * Everything else a page does with colour (button, focus border, panel border, foreground) is chrome and is not checked.
 *
 *   node scripts/check-state-colours.js [root...]   (default roots: webview src/views src/dispatch/model)
 *
 * Prints the number of state-family uses and exits non-zero, one line per stray use, when a token is not in the table.
 */
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const TABLE_FILE = path.join(REPO_ROOT, 'src', 'dispatch', 'model', 'stateColours.ts');
const DEFAULT_ROOTS = ['webview', path.join('src', 'views'), path.join('src', 'dispatch', 'model')];

/** Theme colours that are the Engine alert row's own variants (a background or border of the same alert), each with its reason. */
const VARIANTS = {
  'statusBarItem.warningBackground': 'the status bar can only tint its background: the Engine alert row on that surface',
  'editorWarning.background': 'the tint behind an Engine alert banner (pageState.ts "changed" banner)',
};

const FAMILY = new RegExp(
  '^(charts\\.|testing\\.|editorWarning\\.|editorError\\.|editorInfo\\.|errorForeground$|disabledForeground$|' +
    'statusBarItem\\.(warning|error|prominent)|notifications(Warning|Error|Info)Icon|problems(Warning|Error|Info)Icon|' +
    'list\\.(warning|error)Foreground$)',
);

function tableTokens(file = TABLE_FILE) {
  const text = fs.readFileSync(file, 'utf8');
  return [...text.matchAll(/token:\s*'([^']+)'/g)].map((m) => m[1]);
}

/** Every state-family theme colour a source text names, as `{ token, line }` in dotted theme-colour form. */
function usesIn(text) {
  const out = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (line.startsWith('//') || line.startsWith('*') || line.startsWith('/*')) {
      return;
    }
    for (const m of raw.matchAll(/--vscode-([A-Za-z]+(?:-[A-Za-z]+)*)/g)) {
      out.push({ token: m[1].replace(/-/g, '.'), line: i + 1 });
    }
    for (const m of raw.matchAll(/['"`]([A-Za-z]+(?:\.[A-Za-z]+)+|errorForeground|disabledForeground)['"`]/g)) {
      out.push({ token: m[1], line: i + 1 });
    }
  });
  return out.filter((u) => FAMILY.test(u.token));
}

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) {
    return acc;
  }
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(p, acc);
    } else if (/\.(css|ts|tsx)$/.test(e.name) && e.name !== 'stateColours.ts') {
      acc.push(p);
    }
  }
  return acc;
}

function scan(roots = DEFAULT_ROOTS, base = REPO_ROOT, table = tableTokens()) {
  const allowed = new Set([...table, ...Object.keys(VARIANTS)]);
  let uses = 0;
  const strays = [];
  for (const root of roots) {
    for (const file of walk(path.resolve(base, root))) {
      for (const u of usesIn(fs.readFileSync(file, 'utf8'))) {
        uses += 1;
        if (!allowed.has(u.token)) {
          strays.push(`${path.relative(base, file).split(path.sep).join('/')}:${u.line}: ${u.token} is not in the State colours table`);
        }
      }
    }
  }
  return { uses, strays };
}

if (require.main === module) {
  const roots = process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_ROOTS;
  const { uses, strays } = scan(roots);
  for (const s of strays) {
    console.error(s);
  }
  console.log(`${uses} state-colour uses in ${roots.join(', ')}; ${strays.length} not in the table`);
  process.exit(strays.length === 0 ? 0 : 1);
}

module.exports = { usesIn, scan, tableTokens, VARIANTS };
