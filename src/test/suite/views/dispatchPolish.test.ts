import * as assert from 'assert';
import * as fs from 'fs';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PAGE = path.join(ROOT, 'webview', 'dispatch');
const src = (f: string) => fs.readFileSync(path.join(PAGE, f), 'utf8');
const css = () => fs.readFileSync(path.join(PAGE, 'dispatch.css'), 'utf8');

/**
 * Compiles `components.tsx` to an in-memory CommonJS module and loads it, the same approach
 * dispatchWebview.test.ts uses for HeaderLockup: webview/ sits outside this program's `rootDir`
 * (src/), so a static `import` of it would fail tsc with TS6059.
 */
function loadComponents(): any {
  const entryFile = path.join(PAGE, 'components.tsx');
  const result = esbuildLib.buildSync({
    entryPoints: [entryFile],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    external: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  const mod = new Module(entryFile, undefined);
  mod.filename = entryFile;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(entryFile));
  (mod as any)._compile(code, entryFile);
  return mod.exports;
}

const { EpicMap, LedgerRow } = loadComponents();

suite('Dispatch polish (bw-ypkh.5 AC1): an empty epic row says why instead of showing an empty bar', () => {
  const emptyCard = {
    id: 'bw-aaaa',
    title: 'Empty epic',
    capstone: '',
    rank: 1,
    stripe: 'a',
    open: 0,
    bar: { done: 0, inSession: 0, held: 0, eligible: 0, gated: 0, blocked: 0 },
    live: 'none',
    needs: [],
    unblocks: [],
  };

  test('epicRowEmpty: a card with no open beads renders "No open beads" text instead of an empty bar', () => {
    const html = render(h(EpicMap, { cards: [emptyCard], filter: 'all', onFilter: () => {}, onOpen: () => {} })) as string;
    assert.match(html, /No open beads/, 'states why there is nothing to show');
    assert.doesNotMatch(html, /class="bar"/, 'no empty bar element renders in its place');
  });

  test('epicRowEmpty: a card with open beads still renders the bar, not the empty-state text', () => {
    const card = { ...emptyCard, open: 3, bar: { ...emptyCard.bar, eligible: 3 } };
    const html = render(h(EpicMap, { cards: [card], filter: 'all', onFilter: () => {}, onOpen: () => {} })) as string;
    assert.match(html, /class="bar"/);
    assert.doesNotMatch(html, /No open beads/);
  });
});

suite('Dispatch polish (bw-ypkh.5 AC2): a capacity meter with no reading says so in its row text', () => {
  const noReadingMeter = {
    label: 'Window',
    hasReading: false,
    usedPct: 0,
    usedLabel: 'No reading',
    timeLeftLabel: '',
    tooltip: 'Window: no capacity reading yet. One appears once a dispatched session makes its first API call.',
  };

  test('meterNoReading: row 2 renders "No reading" as visible text, not only inside a hover title', () => {
    const html = render(
      h(LedgerRow, {
        stateBar: [],
        capacityMeters: [noReadingMeter],
        pools: [],
        canSling: true,
        epicPinned: false,
        onPin: () => {},
        onHover: () => {},
        onClear: () => {},
        onSling: () => {},
        onGoTo: () => {},
        onCreateIssue: () => {},
      })
    ) as string;
    const row2 = /<span class="capacity-meter-row2"[^>]*>([^<]*)<\/span>/.exec(html);
    assert.ok(row2, 'the row2 element renders');
    assert.strictEqual(row2![1], 'No reading');
  });
});

suite('Dispatch polish (bw-ypkh.5 AC3): the Critical path toggle looks enabled at rest, like Show done', () => {
  test('criticalPathToggle: the toggle carries no disabled attribute or disabled class', () => {
    const tsx = src('graph.tsx');
    const i = tsx.indexOf('critical-toggle');
    assert.ok(i >= 0, 'found the critical-toggle button');
    const start = tsx.lastIndexOf('<button', i);
    const end = tsx.indexOf('</button>', i);
    const btn = tsx.slice(start, end);
    assert.doesNotMatch(btn, /\bdisabled\b/i, 'no disabled attribute or class');
    assert.doesNotMatch(btn, /aria-disabled/, 'no aria-disabled either');
  });

  test('criticalPathToggle: at rest it paints with the themed secondary-button colours, not a muted/disabled tone', () => {
    const rule = /\.critical-toggle\s*\{([^}]*)\}/.exec(css())?.[1] ?? '';
    assert.ok(rule, '.critical-toggle rule exists');
    assert.match(rule, /color:\s*var\(--button-secondary-fg\)/);
    assert.match(rule, /background:\s*var\(--button-secondary\)/);
    assert.doesNotMatch(rule, /--(mut|muted|disabledForeground)/);
  });
});

suite('Dispatch polish (bw-ypkh.5 AC4): Peek content wraps within PEEK_W, no horizontal overflow', () => {
  test('peekWrap: the two-column grid tracks can shrink (minmax(0, 1fr)), so nowrap list items truncate instead of widening the box', () => {
    const rule = /\.peek-cols\s*\{([^}]*)\}/.exec(css())?.[1] ?? '';
    assert.ok(rule, '.peek-cols rule exists');
    assert.match(
      rule,
      /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/,
      'tracks allow shrinking to the column width instead of growing to fit nowrap content (the same minmax(0, 1fr) idiom .cols already uses)'
    );
  });

  test('peekWrap: each column\'s list items truncate with an ellipsis rather than forcing extra width', () => {
    const rule = /\.peek-col li\s*\{([^}]*)\}/.exec(css())?.[1] ?? '';
    assert.ok(rule, '.peek-col li rule exists');
    assert.match(rule, /white-space:\s*nowrap/);
    assert.match(rule, /overflow:\s*hidden/);
    assert.match(rule, /text-overflow:\s*ellipsis/);
  });

  test('peekWrap: the Peek box itself stays at the fixed PEEK_W width used to place it on the canvas', () => {
    const peekTs = fs.readFileSync(path.join(ROOT, 'src', 'views', 'dispatchPeek.ts'), 'utf8');
    const peekW = /export const PEEK_W = (\d+);/.exec(peekTs)?.[1];
    assert.ok(peekW, 'PEEK_W is defined');
    const rule = /\.peek\s*\{([^}]*)\}/.exec(css())?.[1] ?? '';
    assert.match(rule, new RegExp(`width:\\s*${peekW}px`));
  });
});
