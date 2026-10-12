// bw-fmrd probe: bundle probe-entry.js under the same esbuild config esbuild.js uses for dist/extension.js
// (cjs, platform node, target node20), to see whether the SDK bundles cleanly and how large the result is.
const esbuild = require('esbuild');

esbuild
  .build({
    entryPoints: ['probe-entry.js'],
    bundle: true,
    outfile: 'probe-out.js',
    external: ['vscode'],
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    sourcemap: false,
    logLevel: 'info',
    metafile: true,
  })
  .then((result) => {
    require('fs').writeFileSync('probe-meta.json', JSON.stringify(result.metafile));
    console.log('build ok');
  })
  .catch((e) => {
    console.error('BUILD FAILED');
    console.error(e);
    process.exit(1);
  });
