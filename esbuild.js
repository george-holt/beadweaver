const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const watch = process.argv.includes('--watch');

/**
 * The extension host bundle (Node, CommonJS). `@anthropic-ai/claude-agent-sdk` stays external like `vscode`
 * (bw-hjrn.1): like esbuild itself, it resolves a native CLI binary via `require.resolve` from its own
 * package directory at runtime, which bundling would break — it needs to stay a real node_modules
 * dependency, loaded with a plain `require()` from the installed extension.
 */
const extension = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  external: ['vscode', '@anthropic-ai/claude-agent-sdk'],
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  logLevel: 'info',
};

/** The headless `bw` command-line tool (bw-smgt.2): `node dist/bw.js verify|land|eligible ...`, no VS Code. */
const bw = {
  entryPoints: ['src/cli/bw.ts'],
  bundle: true,
  outfile: 'dist/bw.js',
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
  // beadweaverMark.css's @font-face references the woff2 font by url(); `copy` lets esbuild copy it into
  // dist/webview and rewrite that url() to the right relative path itself, rather than hand-matching one
  // (copyFonts, below, still places a copy at the fixed path other callers of the font may rely on).
  loader: { '.woff2': 'copy' },
  logLevel: 'info',
};

/**
 * The dependency-views layout adapter (src/views/dependencyLayout.ts), bundled as its own webview chunk,
 * dist/webview/dependencyLayout.js, so elkjs (1.6 MB minified) never rides along in dispatch.js: a panel
 * loads this script with its own <script> tag only when a dependency view opens (bw-uczr.2).
 */
const dependencyLayoutWebview = {
  entryPoints: { dependencyLayout: 'src/views/dependencyLayout.ts' },
  bundle: true,
  outdir: 'dist/webview',
  format: 'iife',
  globalName: 'BwDependencyLayout',
  platform: 'browser',
  target: 'es2022',
  sourcemap: true,
  logLevel: 'info',
};

/** The codicon font and its stylesheet (its @font-face is `url(./codicon.ttf)`), copied next to the page scripts so the webview CSP can serve them. Resolved via Node's module resolution (not a path.join off __dirname) so this also works from a bead worktree, which has no node_modules of its own. */
function copyCodicons() {
  const from = path.dirname(require.resolve('@vscode/codicons/package.json')) + '/dist';
  fs.mkdirSync('dist/webview', { recursive: true });
  for (const name of ['codicon.css', 'codicon.ttf']) {
    fs.copyFileSync(path.join(from, name), path.join('dist/webview', name));
  }
}

/** The BeadweaverMark wordmark font (beadweaverMark.css's @font-face is `url(../../resources/fonts/...)`), copied next to the page scripts so the webview CSP can serve it. */
function copyFonts() {
  const dest = 'dist/webview/resources/fonts';
  fs.mkdirSync(dest, { recursive: true });
  for (const name of ['IBMPlexSans-SemiBold.woff2', 'LICENSE.txt']) {
    fs.copyFileSync(path.join('resources/fonts', name), path.join(dest, name));
  }
}

Promise.all([extension, bw, dispatchWebview, dependencyLayoutWebview].map((options) => esbuild.context(options)))
  .then(async (contexts) => {
    copyCodicons();
    copyFonts();
    if (watch) {
      await Promise.all(contexts.map((ctx) => ctx.watch()));
    } else {
      await Promise.all(contexts.map((ctx) => ctx.rebuild()));
      await Promise.all(contexts.map((ctx) => ctx.dispose()));
    }
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
