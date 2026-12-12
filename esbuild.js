const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// Every bundle below minifies except under --watch (bw-aabv), so a dev build stays readable while
// debugging and the shipped one is small; the sourcemaps still map either back to src/.
const watch = process.argv.includes('--watch');

/**
 * The commit hash and dirty flag this build is stamped with (bw-rnja, docs/design/delivery-metrics.md#deploy):
 * `package.json`'s version has stayed 0.0.1 since the scaffold, so the running commit -- read back
 * at activation by src/metrics/deployLog.ts's `buildIdentity()` -- is the extension's real build
 * identity. Never throws: a checkout with no git history (a packaged tarball with `.git` stripped)
 * still produces a bundle, just with an empty commit and `dirty: false`.
 */
function buildIdentity() {
  try {
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd: __dirname }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8', cwd: __dirname }).trim() !== '';
    return { commit, dirty };
  } catch {
    return { commit: '', dirty: false };
  }
}

// Computed once (not re-derived per build config) so the `define` below and the sidecar file
// written alongside dist/extension.js agree even if the working tree changes mid-build.
const identity = buildIdentity();

/**
 * `identity` written next to dist/extension.js, readable with plain `fs` -- the unit test for
 * AC1 (src/test/suite/metrics/deployLog.test.ts) cross-checks it against the bundle without
 * itself running git, since the unit tier may not start processes (bw-qhru.4).
 */
function writeBuildIdentityFile() {
  fs.mkdirSync('dist', { recursive: true });
  fs.writeFileSync('dist/build-identity.json', JSON.stringify(identity, null, 2));
}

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
  minify: !watch,
  logLevel: 'info',
  define: { __BW_BUILD__: JSON.stringify(identity) },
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
  minify: !watch,
  logLevel: 'info',
};

/** What scripts/set-gate-commands.js runs ("Set up verification", bw-thax.3): the project-settings writer, no VS Code. */
const setGateCommands = {
  entryPoints: ['src/settings/setGateCommands.ts'],
  bundle: true,
  outfile: 'dist/set-gate-commands.js',
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  minify: !watch,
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
  minify: !watch,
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
  minify: !watch,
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

Promise.all([extension, bw, setGateCommands, dispatchWebview, dependencyLayoutWebview].map((options) => esbuild.context(options)))
  .then(async (contexts) => {
    copyCodicons();
    copyFonts();
    writeBuildIdentityFile();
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
