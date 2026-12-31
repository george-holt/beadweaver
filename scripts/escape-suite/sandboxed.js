#!/usr/bin/env node
'use strict';
/*
 * Runs shell commands the way a bounded Linux session runs them (bw-dhns.7): the real `claude` in its sandbox, with the
 * launch settings and permission flags Beadweaver writes, and a stand-in for the model (no credentials, no cost) that
 * asks for exactly these calls. Differs from a shipped session in the permission mode only: `default` with Bash, Read,
 * Write and Edit allowed, since `auto` asks the model to judge each call. Allowed everywhere, so that only the sandbox
 * and the hooks of the launch settings are left to refuse one.
 *
 *   node sandboxed.js --beads <dir> --home <beadweaver home> --config <claude config dir> -- <argv...>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { startStub } = require('../../docs/spikes/claude-sandbox-linux/stub.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** The product's own modules, bundled from source: `out/` may be another step's to rebuild. */
let product;
function load() {
  if (product) return product;
  const dir = tempWorkspace('bw-bundle-');
  process.once('exit', () => removeTempWorkspace(dir));
  const outfile = path.join(dir, 'product.js');
  const from = (name) => JSON.stringify(path.join(ROOT, 'src', 'dispatch', name));
  require('esbuild').buildSync({
    stdin: { contents: `export * from ${from('boundary')}; export * from ${from('isolation')}; export * from ${from('permissions')}; export * from ${from('windowsBoundary')}; export * from ${from('claudeExecutable')};`, resolveDir: ROOT, loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    logLevel: 'error',
  });
  product = require(outfile);
  return product;
}

const claudePath = () => (fs.existsSync('/opt/claude/node_modules/.bin/claude') ? '/opt/claude/node_modules/.bin/claude' : 'claude');

const WRITE_GATE = path.join(ROOT, 'scripts', 'dispatch', 'write-gate.js');

/** One session in `cwd` that makes each of `commands` (a shell command, or `{ tool, input }`); returns `[{ error, text }]`. */
async function runBounded({ cwd, env = process.env, project, configDir, commands }) {
  const { LinuxBoundary, isolationSettingsJson, liteSessionFlags } = load();
  const boundary = new LinuxBoundary(() => ({ writeGate: WRITE_GATE, ...project }));
  const why = await boundary.unavailable();
  if (why !== undefined) throw new Error(`no boundary: ${why}`);
  fs.mkdirSync(configDir, { recursive: true });
  const settings = path.join(configDir, 'isolation.json');
  fs.writeFileSync(settings, isolationSettingsJson(os.homedir(), undefined, boundary.settings(false, false, path.basename(cwd))));
  const flags = liteSessionFlags({ verifyCommands: [], allowedCommands: [], isolationSettings: settings })
    .replace('--permission-mode auto', '--permission-mode default')
    .replace('--allowedTools ', '--allowedTools "Bash" "Read" "Write" "Edit" ');
  const stub = await startStub(commands.map((command) => (typeof command === 'string' ? { command, timeout: 600000 } : command)));
  try {
    // The product's own seal of the main .git (bw-dhns.12), around the same line a launch types.
    const line = boundary.command(`claude -p go ${flags}`, cwd, false);
    if (!line.startsWith('bwrap ')) throw new Error(`the session would not be sealed: ${line.slice(0, 200)}`);
    const child = spawn(line.replace(' -- claude ', ` -- ${claudePath()} `), {
      cwd,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...env, CLAUDE_CONFIG_DIR: configDir, ANTHROPIC_BASE_URL: `http://127.0.0.1:${stub.port}`, ANTHROPIC_API_KEY: 'sk-ant-stub', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' },
    });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    const code = await new Promise((resolve) => child.on('close', resolve));
    if (code !== 0 || stub.results.length !== commands.length) throw new Error(`claude exit ${code} after ${stub.results.length} of ${commands.length} calls: ${output.trim().slice(-600)}`);
    return stub.results;
  } finally {
    stub.close();
    boundary.close();
  }
}

const quote = (arg) => `'${arg.replace(/'/g, `'\\''`)}'`;

async function main(argv) {
  const at = argv.indexOf('--');
  const option = (name) => argv[argv.indexOf(name) + 1];
  const [result] = await runBounded({
    cwd: process.cwd(),
    project: { beadsDir: option('--beads'), beadweaverHome: option('--home'), hiddenPaths: ['/run'] },
    configDir: option('--config'),
    commands: [argv.slice(at + 1).map(quote).join(' ')],
  });
  if (result.error) process.stderr.write(result.text);
  return result.error ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      process.stderr.write(`${e.message}\n`);
      process.exit(2);
    },
  );
}

module.exports = { load, runBounded, WRITE_GATE };
