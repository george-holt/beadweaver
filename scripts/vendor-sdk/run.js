#!/usr/bin/env node
'use strict';

/*
 * Vendors the exact runtime dependency closure `@anthropic-ai/claude-agent-sdk` needs into `vendor/node_modules/`
 * (bw-etns). `.vscodeignore`'s blanket `node_modules/**` exclusion keeps the VSIX small for every other
 * dependency (esbuild already inlines preact/codicons into `dist/`), but capacity.ts's `makeCapacityQueryOpener`
 * dynamically `require()`s this one package at runtime (bw-jeuj: it is ESM-only and ships a ~250MB
 * platform-specific native binary, so it can't be esbuild-bundled) -- so it needs to ship as real files, not
 * get compiled away.
 *
 * The closure is computed by walking each package's own `dependencies`/`peerDependencies` fields against what
 * npm already resolved on disk (this project's flat, hoisted `node_modules/`), instead of a hand-written list
 * in `.vscodeignore`: a future SDK version that adds a new transitive dependency is picked up automatically the
 * next time this runs, rather than silently reproducing bw-jeuj's original "Cannot find module" crash for just
 * that one new package.
 *
 *   node scripts/vendor-sdk/run.js
 *
 * Platform-scoped: only the one optional platform package npm actually resolved for the machine this runs on
 * is copied (here, always win32-x64 -- bw-etns.1/.2 track Mac/Linux support as separate follow-up work).
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const NODE_MODULES = path.join(ROOT, 'node_modules');
const VENDOR_NODE_MODULES = path.join(ROOT, 'vendor', 'node_modules');

const ENTRY_PACKAGES = ['@anthropic-ai/claude-agent-sdk'];

function packageDir(name) {
  return path.join(NODE_MODULES, ...name.split('/'));
}

function readPackageJson(name) {
  return JSON.parse(fs.readFileSync(path.join(packageDir(name), 'package.json'), 'utf8'));
}

/** The optional platform-native package npm resolved for this machine, if this package declares any (only
 * `@anthropic-ai/claude-agent-sdk` itself does -- one entry per OS/arch, npm installs just the matching one). */
function platformOptionalDependency(pkgJson) {
  const opt = pkgJson.optionalDependencies || {};
  return Object.keys(opt).find((name) => fs.existsSync(packageDir(name)));
}

function copyPackage(name) {
  const dest = path.join(VENDOR_NODE_MODULES, ...name.split('/'));
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(packageDir(name), dest, { recursive: true });
}

function main() {
  const needed = new Set();
  const missing = [];
  const queue = [...ENTRY_PACKAGES];

  while (queue.length > 0) {
    const name = queue.shift();
    if (needed.has(name) || missing.includes(name)) {
      continue;
    }
    if (!fs.existsSync(packageDir(name))) {
      missing.push(name);
      continue;
    }
    needed.add(name);
    const pkgJson = readPackageJson(name);
    for (const dep of Object.keys({ ...pkgJson.dependencies, ...pkgJson.peerDependencies })) {
      queue.push(dep);
    }
    const platformDep = platformOptionalDependency(pkgJson);
    if (platformDep) {
      queue.push(platformDep);
    }
  }

  if (missing.length > 0) {
    console.warn(`vendor-sdk: not found in node_modules, skipped (likely an unused optional peer): ${missing.sort().join(', ')}`);
  }

  fs.rmSync(VENDOR_NODE_MODULES, { recursive: true, force: true });
  for (const name of needed) {
    copyPackage(name);
  }

  console.log(`vendor-sdk: vendored ${needed.size} package(s) into ${path.relative(ROOT, VENDOR_NODE_MODULES)}:`);
  for (const name of [...needed].sort()) {
    console.log(`  ${name}`);
  }
}

main();
