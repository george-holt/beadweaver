#!/usr/bin/env node
'use strict';

/*
 * Just-in-time decision context (bw-tvqe.2). Given file paths, prints the decision log path and the
 * design page of every component (kit config `components`) whose globs match any path, deduplicated,
 * one per line. Read what it prints; do not read the whole decision history.
 *   node .claude/kit/scripts/decision-context.js <path>...
 * Exits 1 with a message naming the offending key if the kit config is malformed.
 */

const path = require('path');
const { readKitConfig, decisionsConfig, componentsConfig } = require(path.join(__dirname, '..', 'hooks', 'lib', 'kit-config'));

/** Glob to RegExp: ** crosses directories, * and ? stay inside one path segment. */
function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

const norm = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '');

function contextFor(files, config) {
  const { log } = decisionsConfig(config);
  const components = componentsConfig(config);
  const lines = [log];
  for (const comp of components) {
    const res = comp.paths.map(globToRegExp);
    if (files.some((f) => res.some((r) => r.test(norm(f)))) && !lines.includes(comp.spec)) lines.push(comp.spec);
  }
  return lines;
}

if (require.main === module) {
  try {
    console.log(contextFor(process.argv.slice(2), readKitConfig(process.cwd())).join('\n'));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { contextFor, globToRegExp };
