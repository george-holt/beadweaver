#!/usr/bin/env node
'use strict';

/*
 * The listing says Beadweaver itself sends nothing over the network (bw-egej.3). This checks it on every build: it reads
 * what the package ships and fails when shipped Beadweaver code gains a way to reach an outside service.
 *
 *   node scripts/check-shipped-network.js [repo]   exit 1 when a shipped file other than the vendored SDK is flagged
 *
 * What ships is read from `.vscodeignore`'s `!` lines (the same list vsce packages), so a new shipped folder is scanned
 * without touching this file. A shipped path that is not built yet (dist, vendor, plugin before `npm run compile`) is skipped.
 *
 * A file is flagged for:
 *   url      an http(s)/ws(s)/ftp URL whose host is not in ALLOWED_HOSTS
 *   api      a call of the global fetch, XMLHttpRequest, WebSocket, EventSource or navigator.sendBeacon
 *   module   a require/import of https, tls, dgram, http2 or dns (http and net are loopback and pipe use: see ALLOWED_MODULES)
 *   shell    curl, wget or Invoke-WebRequest in a shipped script or command file
 *
 * Limits, said plainly: this reads text, so a host built at run time (http.request({host: variable})) is not seen. The
 * loopback modules (http, net) are therefore allowed only because every URL and host literal next to them is checked.
 *
 * The vendored Claude Agent SDK (vendor/) is scanned and listed on its own and never fails the check: its traffic goes
 * to Anthropic as the user's own Claude Code, and the listing names it that way.
 */

const fs = require('node:fs');
const path = require('node:path');

/** Hosts a shipped file may name: loopback, and XML/license namespaces that are identifiers, never requests. */
const ALLOWED_HOSTS = [
  'localhost',
  '127.0.0.1',
  '[::1]',
  '0.0.0.0',
  'www.w3.org', // SVG/XML namespace URIs
  'www.eclipse.org', // EPL license text in a bundled library header
  'json-schema.org', // $schema identifiers
  'example.com', // placeholder in docs/commands, never fetched
];

/** Node modules a shipped file may load: loopback HTTP (bd serve, Gas City supervisor) and local pipes/sockets. */
const ALLOWED_MODULES = ['http', 'net'];

const OUTSIDE_MODULES = ['https', 'tls', 'dgram', 'http2', 'dns'];

const CODE = /\.(js|mjs|cjs|html|css|sh|ps1|svg)$/i;
const TEXT = /\.(js|mjs|cjs|html|css|sh|ps1|svg|md)$/i;
const VENDOR = 'vendor';

const URL_RE = /\b(?:https?|wss?|ftp):\/\/(\[[0-9a-f:]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)/gi;
// A call of the global: not a method (`.fetch(`), not a longer name (`prefetch(`), not a declaration (`function fetch(`).
const API_RE = /(?<![.\w$])(?:fetch\s*\(|new\s+(?:XMLHttpRequest|WebSocket|EventSource)\b|navigator\s*\.\s*sendBeacon\b)/g;
const MODULE_RE = new RegExp(
  `(?:require\\s*\\(\\s*|\\bfrom\\s*|\\bimport\\s*\\(?\\s*)["'](?:node:)?(${OUTSIDE_MODULES.join('|')})["']`,
  'g',
);
const SHELL_RE = /\b(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod)\b/g;

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/**
 * @param file  posix path relative to the repo, for the report and for the shell rule
 * @param text  the file's text
 * @returns {{file: string, line: number, kind: string, match: string}[]}
 */
function scanText(file, text) {
  const found = [];
  const add = (kind, m) => found.push({ file, line: lineOf(text, m.index), kind, match: m[0].slice(0, 80) });
  // Links in a README, a manifest, a license or a schema id are text for a reader, not a request: only code is read for them.
  if (CODE.test(file)) {
    for (const m of text.matchAll(URL_RE)) {
      const host = m[1].toLowerCase();
      if (!ALLOWED_HOSTS.includes(host)) add('url', m);
    }
    for (const m of text.matchAll(API_RE)) add('api', m);
    for (const m of text.matchAll(MODULE_RE)) add('module', m);
  }
  // A command or script an agent runs could shell out to curl: code and the markdown commands.
  if (CODE.test(file) || /(^|\/)commands\/[^/]+\.md$/i.test(file)) {
    for (const m of text.matchAll(SHELL_RE)) add('shell', m);
  }
  return found;
}

/** The shipped paths named by `.vscodeignore`'s `!` lines: files, `dir/**` folders, `dir/*.ext` globs. */
function shippedPatterns(vscodeignore) {
  return vscodeignore
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('!'))
    .map((l) => l.slice(1));
}

function expand(repo, pattern) {
  const abs = path.join(repo, pattern.replace(/\/\*\*$/, '').replace(/\/\*\.(\w+)$/, ''));
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    return []; // not built yet, or not present in this checkout
  }
  const ext = /\/\*\.(\w+)$/.exec(pattern)?.[1];
  const out = [];
  const walk = (p) => {
    const s = fs.statSync(p);
    if (s.isDirectory()) {
      for (const e of fs.readdirSync(p)) walk(path.join(p, e));
    } else if (!ext || p.endsWith(`.${ext}`)) {
      out.push(path.relative(repo, p).split(path.sep).join('/'));
    }
  };
  if (stat.isDirectory() || !ext) walk(abs);
  return out;
}

/** Every shipped file, deduplicated, split into Beadweaver's own and the vendored SDK's. */
function shippedFiles(repo) {
  const ignore = fs.readFileSync(path.join(repo, '.vscodeignore'), 'utf8');
  const all = new Set();
  for (const p of shippedPatterns(ignore)) for (const f of expand(repo, p)) all.add(f);
  const files = [...all].sort();
  return {
    own: files.filter((f) => !f.startsWith(`${VENDOR}/`)),
    vendor: files.filter((f) => f.startsWith(`${VENDOR}/`)),
  };
}

/** @param read (relative path) => text */
function scan(files, read) {
  const found = [];
  for (const f of files) {
    if (!TEXT.test(f)) continue;
    let text;
    try {
      text = read(f);
    } catch {
      continue;
    }
    found.push(...scanText(f, text));
  }
  return found;
}

/** One line per file, kind and text, with the first line it is on and how many times it appears. */
function fmtAll(found) {
  const groups = new Map();
  for (const f of found) {
    const key = `${f.file}\0${f.kind}\0${f.match.replace(/\s+/g, ' ')}`;
    const g = groups.get(key);
    if (g) g.count += 1;
    else groups.set(key, { ...f, match: f.match.replace(/\s+/g, ' '), count: 1 });
  }
  return [...groups.values()].map((g) => `  ${g.file}:${g.line}  ${g.kind}  ${g.match}${g.count > 1 ? `  (x${g.count})` : ''}\n`).join('');
}

function main(argv) {
  const repo = path.resolve(argv[0] || path.join(__dirname, '..'));
  const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
  const { own, vendor } = shippedFiles(repo);
  const ownFound = scan(own, read);
  const vendorFound = scan(vendor, read);
  process.stdout.write(`shipped Beadweaver files scanned: ${own.length}\n`);
  process.stdout.write('outside network use in shipped Beadweaver code:\n');
  process.stdout.write(ownFound.length ? fmtAll(ownFound) : '  none\n');
  const vendorHosts = [...new Set(vendorFound.filter((f) => f.kind === 'url').map((f) => /\/\/(.*)$/.exec(f.match)[1]))].sort();
  process.stdout.write(
    `vendored Claude Agent SDK, listed apart (${vendor.length} files, ${vendorFound.length} matches; its traffic is the user's own Claude Code to Anthropic):\n`,
  );
  process.stdout.write(vendorHosts.length ? `  hosts named: ${vendorHosts.join(', ')}\n` : '  none\n');
  if (ownFound.length) {
    process.stderr.write(
      'The listing says Beadweaver itself sends nothing over the network. Remove the call, or, if it is loopback, name its host in ALLOWED_HOSTS in scripts/check-shipped-network.js with the reason.\n',
    );
  }
  process.exit(ownFound.length ? 1 : 0);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { scanText, scan, shippedFiles, shippedPatterns, ALLOWED_HOSTS, ALLOWED_MODULES, OUTSIDE_MODULES };
