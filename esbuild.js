const esbuild = require('esbuild');

const watch = process.argv.includes('--watch');

/** The extension host bundle (Node, CommonJS). */
const extension = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  logLevel: 'info',
};

/** The Dispatch panel's, the sidebar strip's and the Planning panel's pages (browser, Preact): dist/webview/{dispatch,strip,planning}.js, plus the .css each imports. */
const dispatchWebview = {
  entryPoints: { dispatch: 'webview/dispatch/index.tsx', strip: 'webview/dispatch/strip.tsx', planning: 'webview/planning/index.tsx' },
  bundle: true,
  outdir: 'dist/webview',
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  sourcemap: true,
  logLevel: 'info',
};

Promise.all([extension, dispatchWebview].map((options) => esbuild.context(options)))
  .then(async (contexts) => {
    if (watch) {
      await Promise.all(contexts.map((ctx) => ctx.watch()));
    } else {
      await Promise.all(contexts.map((ctx) => ctx.rebuild()));
      await Promise.all(contexts.map((ctx) => ctx.dispose()));
    }
  })
  .catch(() => process.exit(1));
