const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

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

/** The Dispatch panel's, the sidebar strip's, the Planning panel's and the slot planner's pages (browser, Preact): dist/webview/{dispatch,strip,planning,planner}.js, plus the .css each imports. */
const dispatchWebview = {
  entryPoints: { dispatch: 'webview/dispatch/index.tsx', strip: 'webview/dispatch/strip.tsx', planning: 'webview/planning/index.tsx', planner: 'webview/planner/index.tsx' },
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

/** The codicon font and its stylesheet (its @font-face is `url(./codicon.ttf)`), copied next to the page scripts so the webview CSP can serve them. */
function copyCodicons() {
  const from = path.join(__dirname, 'node_modules', '@vscode', 'codicons', 'dist');
  fs.mkdirSync('dist/webview', { recursive: true });
  for (const name of ['codicon.css', 'codicon.ttf']) {
    fs.copyFileSync(path.join(from, name), path.join('dist/webview', name));
  }
}

Promise.all([extension, dispatchWebview].map((options) => esbuild.context(options)))
  .then(async (contexts) => {
    copyCodicons();
    if (watch) {
      await Promise.all(contexts.map((ctx) => ctx.watch()));
    } else {
      await Promise.all(contexts.map((ctx) => ctx.rebuild()));
      await Promise.all(contexts.map((ctx) => ctx.dispose()));
    }
  })
  .catch(() => process.exit(1));
