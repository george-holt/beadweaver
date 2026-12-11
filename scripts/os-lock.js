'use strict';
// A lock between processes that the operating system owns (bw-kmnp, epic bw-rgfh).
//   const { take, holder } = require('./os-lock.js');
//   const got = await take('demo', { pid: process.pid, label: 'run' });
//   if (got.held) { ...; await got.release(); } else console.error(`busy: ${JSON.stringify(got.holder)}`);
// The lock is a listening socket: a named pipe \\.\pipe\beadweaver-<name> on Windows, an abstract socket
// \0beadweaver-<name> on Linux. A second listen on the same address fails EADDRINUSE, and the OS frees the address the
// moment the holder exits, however it exits, so there is no file to delete and no pid to judge. The holder answers a
// connection with its record as one JSON line, which is how a waiter learns who holds it, best-effort and with a short
// timeout: an address in use means held even when the holder (blocked in spawnSync) never answers (bw-dsrq). The server is unref'd, so a
// held lock never keeps a process alive. CommonJS, so scripts and src both require it.
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const NAME = /^[A-Za-z0-9._-]+$/;
const CONNECT_RETRIES = 50;
const ASK_TIMEOUT_MS = 200;
/** What holder() resolves to for a lock that is held by a process that did not answer. */
const SILENT_HOLDER = Object.freeze({ silent: true });

function address(name) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error(`os-lock: invalid lock name ${JSON.stringify(name)} (letters, digits, . _ - only)`);
  if (process.platform === 'win32') return `\\\\.\\pipe\\beadweaver-${name}`;
  if (process.platform === 'linux') return `\0beadweaver-${name}`;
  // macOS has no abstract sockets (bw-fuyk): a Unix socket file in the temp directory instead. Unlike the other two, the file
  // outlives a process that dies without closing, so take() removes a stale one (nobody answers a connect) and retries.
  // Fixed /tmp, not os.tmpdir(): a sealed test environment points TMPDIR elsewhere, which would give the same lock a
  // different address, and a long TMPDIR pushes the path past macOS's 104-byte socket path limit. The uid keeps users apart.
  if (process.platform === 'darwin') return path.join('/tmp', `beadweaver-${os.userInfo().uid}-${name}.sock`);
  throw new Error(`os-lock: unsupported platform ${process.platform} (needs Windows named pipes, Linux abstract sockets or macOS socket files)`);
}

/** A socket file is a real file only on macOS; the other two addresses have nothing to delete. */
function isSocketFile(addr) {
  return process.platform === 'darwin' && addr.endsWith('.sock');
}

/** Ask whoever listens on `addr` for its record, giving up after ASK_TIMEOUT_MS (bw-dsrq: the holder answers on its
 * own event loop, which a spawnSync blocks for minutes). Resolves to `{ state: 'answered', record }`, `{ state: 'free' }`
 * when the connect fails (nobody listens), or `{ state: 'silent' }` when someone listens but does not answer in time. */
function ask(addr) {
  return new Promise((resolve) => {
    const socket = net.connect(addr);
    let data = '';
    let connected = false;
    const done = (result) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => done({ state: 'silent' }), ASK_TIMEOUT_MS);
    socket.setEncoding('utf8');
    socket.on('connect', () => (connected = true));
    socket.on('data', (chunk) => (data += chunk));
    socket.on('error', () => done(connected ? { state: 'silent' } : { state: 'free' }));
    socket.on('end', () => {
      try {
        done({ state: 'answered', record: JSON.parse(data.split('\n')[0]) });
      } catch {
        done({ state: 'silent' });
      }
    });
  });
}

function listen(addr, record) {
  return new Promise((resolve, reject) => {
    const line = `${JSON.stringify(record ?? null)}\n`;
    const server = net.createServer((socket) => {
      socket.on('error', () => {});
      socket.end(line);
    });
    server.once('error', reject);
    server.listen(addr, () => {
      server.removeListener('error', reject);
      server.on('error', () => {});
      server.unref();
      // A normal exit leaves the socket file behind (server.close is not run); remove it. A crash is handled by take().
      if (isSocketFile(addr)) process.on('exit', () => { try { if (server.listening) fs.unlinkSync(addr); } catch { /* already gone */ } });
      resolve(server);
    });
  });
}

/**
 * Take the lock `name`. Resolves to `{ held: true, release }` when this process now holds it, or `{ held: false, holder }`
 * (the holder's record) when another process does. It does not wait: a caller that wants to wait retries. `release()`
 * returns a promise and may be called twice; exiting the process releases too.
 */
async function take(name, record) {
  const addr = address(name);
  for (let attempt = 0; attempt < CONNECT_RETRIES; attempt++) {
    try {
      const server = await listen(addr, record);
      let closing;
      const release = () => (closing ??= new Promise((resolve) => server.close(() => resolve())));
      return { held: true, release };
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e;
    }
    // The address is in use, so the lock is held, whether or not the holder answers (bw-dsrq): the answer only names it.
    const got = await ask(addr);
    if (got.state === 'answered') return { held: false, holder: got.record };
    if (got.state === 'silent') return { held: false };
    // 'free': the holder went away between our listen and our connect, so try the listen again. On macOS the address is a
    // file the dead holder left behind, so remove it first (a connect just failed, so nobody owns it).
    if (isSocketFile(addr)) {
      try { fs.unlinkSync(addr); } catch { /* another waiter removed it */ }
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`os-lock: ${name} is in use but nothing listens on it`);
}

/** The record of whoever holds `name`; undefined when nobody does; SILENT_HOLDER (`{ silent: true }`) when it is held
 * by a process that does not answer in time. */
async function holder(name) {
  const got = await ask(address(name));
  if (got.state === 'answered') return got.record;
  return got.state === 'silent' ? SILENT_HOLDER : undefined;
}

module.exports = { take, holder, address, SILENT_HOLDER };
