#!/usr/bin/env node
'use strict';

/*
 * Vendors `@anthropic-ai/claude-agent-sdk` itself into `vendor/node_modules/` (bw-etns, narrowed by bw-cmys).
 * `.vscodeignore`'s blanket `node_modules/**` exclusion keeps the VSIX small for every other dependency
 * (esbuild already inlines preact/codicons into `dist/`), but capacity.ts's `makeCapacityQueryOpener`
 * dynamically `require()`s this one package at runtime (bw-jeuj: it is ESM-only, so it can't be
 * esbuild-bundled) -- so it needs to ship as real files, not get compiled away.
 *
 * bw-cmys: this used to also walk the package's own `dependencies`/`peerDependencies` and copy whichever
 * platform-native optional package npm resolved (e.g. `@anthropic-ai/claude-agent-sdk-win32-x64`, a ~250MB
 * native binary) -- `sdk.mjs` only needs that binary to resolve its own default `pathToClaudeCodeExecutable`
 * when the caller omits it (grep: `sdk.mjs` imports nothing but Node builtins), and
 * `claudeExecutable.ts`'s `resolveClaudeExecutable` now supplies the user's own installed `claude` instead,
 * so neither the platform package nor the peer-dependency closure it dragged in (~97 packages: express,
 * hono, ajv, ...) needs to ship at all. Only the SDK package's own declared `files` (its `package.json`)
 * are copied.
 *
 *   node scripts/vendor-sdk/run.js
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const NODE_MODULES = path.join(ROOT, 'node_modules');
const VENDOR_NODE_MODULES = path.join(ROOT, 'vendor', 'node_modules');

const SDK_PACKAGE = '@anthropic-ai/claude-agent-sdk';

function packageDir(name) {
  return path.join(NODE_MODULES, ...name.split('/'));
}

function copySdkPackage() {
  const src = packageDir(SDK_PACKAGE);
  const pkgJson = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
  const dest = path.join(VENDOR_NODE_MODULES, ...SDK_PACKAGE.split('/'));
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  const entries = ['package.json', ...(pkgJson.files || [])];
  let copied = 0;
  for (const entry of entries) {
    const from = path.join(src, entry);
    if (!fs.existsSync(from)) {
      continue;
    }
    fs.cpSync(from, path.join(dest, entry), { recursive: true });
    copied++;
  }
  return copied;
}

function main() {
  if (!fs.existsSync(packageDir(SDK_PACKAGE))) {
    console.warn(`vendor-sdk: ${SDK_PACKAGE} not found in node_modules, skipped`);
    fs.rmSync(VENDOR_NODE_MODULES, { recursive: true, force: true });
    return;
  }

  fs.rmSync(VENDOR_NODE_MODULES, { recursive: true, force: true });
  const copied = copySdkPackage();

  console.log(`vendor-sdk: vendored ${SDK_PACKAGE} (${copied} files) into ${path.relative(ROOT, VENDOR_NODE_MODULES)}`);
}

main();
