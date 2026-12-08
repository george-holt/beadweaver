'use strict';
// A lock between processes that the operating system owns (bw-kmnp, epic bw-rgfh).
//   const { take, holder } = require('./os-lock.js');
//   const got = await take('demo', { pid: process.pid, label: 'run' });
//   if (got.held) { ...; await got.release(); } else console.error(`busy: ${JSON.stringify(got.holder)}`);
// The lock is a listening socket: a named pipe \\.\pipe\beadweaver-<name> on Windows, an abstract socket
// \0beadweaver-<name> on Linux. A second listen on the same address fails EADDRINUSE, and the OS frees the address the
// moment the holder exits, however it exits, so there is no file to delete and no pid to judge. The holder answers a
// connection with its record as one JSON line, which is how a waiter learns who holds it. The server is unref'd, so a
// held lock never keeps a process alive. CommonJS, so scripts and src both require it.
const net = require('node:net');

const NAME = /^[A-Za-z0-9._-]+$/;
const CONNECT_RETRIES = 50;

function address(name) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error(`os-lock: invalid lock name ${JSON.stringify(name)} (letters, digits, . _ - only)`);
  if (process.platform === 'win32') return `\\\\.\\pipe\\beadweaver-${name}`;
  if (process.platform === 'linux') return `\0beadweaver-${name}`;
  throw new Error(`os-lock: unsupported platform ${process.platform} (needs Windows named pipes or Linux abstract sockets)`);
}

/** Ask whoever listens on `addr` for its record. Resolves to the record, or undefined when nobody listens. */
function ask(addr) {
  return new Promise((resolve) => {
    const socket = net.connect(addr);
    let data = '';
    const done = (record) => {
      socket.destroy();
      resolve(record);
    };
    socket.setEncoding('utf8');
    socket.setTimeout(5000, () => done(undefined));
    socket.on('data', (chunk) => (data += chunk));
    socket.on('error', () => done(undefined));
    socket.on('end', () => {
      try {
        done(JSON.parse(data.split('\n')[0]));
      } catch {
        done(undefined);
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
    const held = await ask(addr);
    // undefined: the holder went away between our listen and our connect (or answers nothing), so try the listen again.
    if (held !== undefined) return { held: false, holder: held };
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`os-lock: ${name} is in use but its holder does not answer`);
}

/** The record of whoever holds `name`, or undefined when nobody does. */
function holder(name) {
  return ask(address(name));
}

module.exports = { take, holder, address };
