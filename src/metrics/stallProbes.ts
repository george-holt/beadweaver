/**
 * What a command stall is timed against (bw-gsgx, src/metrics/commandStalls.ts): one trivial query to the workspace's
 * Dolt server and one small disk write. Neither spawns a process, so a slow spawn cannot make either look slow.
 * No `vscode` import.
 *
 * The query speaks the MySQL protocol directly (Dolt's wire protocol), as `root` with no password, which is what a
 * local Dolt server accepts. A server that wants a password or TLS answers with a refusal, which is still a timed
 * answer from the server.
 */

import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { detectStorageProfile, mainCheckoutOf, profileFor, StorageProfile } from '../backend/storageProfile';
import { ProbeResult } from './commandStalls';

/** A probe with no answer by now is recorded as timed out. */
const TIMEOUT_MS = 30_000;

export interface DoltTarget {
  host: string;
  port: number;
  user: string;
}

function readPort(file: string): number | undefined {
  try {
    const port = Number(fs.readFileSync(file, 'utf8').trim());
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined;
  } catch {
    return undefined;
  }
}

/** Where `folder`'s Dolt server listens now (a per-repo server's port changes on every start), or undefined for none. */
export function doltTarget(folder: string, home?: string): DoltTarget | undefined {
  const profile: StorageProfile = home === undefined ? profileFor(folder) : profileFor(folder, home);
  const beads = profile.beadsDir ?? path.join(mainCheckoutOf(folder), '.beads');
  if (profile.mode === 'remote-service') {
    let port: unknown;
    try {
      port = (JSON.parse(fs.readFileSync(path.join(beads, 'metadata.json'), 'utf8')) as { dolt_server_port?: unknown }).dolt_server_port;
    } catch {
      return undefined;
    }
    return profile.service?.host && typeof port === 'number' ? { host: profile.service.host, port, user: profile.service.user ?? 'root' } : undefined;
  }
  // A bead worktree's .beads redirects to the main checkout's, so read the store's mode from there.
  if (detectStorageProfile(folder, beads).mode !== 'local-service') {
    return undefined;
  }
  const port = readPort(path.join(beads, 'dolt-server.port')) ?? (profile.service?.topology === 'shared' ? readPort(path.join(os.homedir(), '.beads', 'shared-server', 'dolt-server.port')) : undefined);
  return port === undefined ? undefined : { host: '127.0.0.1', port, user: 'root' };
}

/** One MySQL packet: 3-byte length, sequence number, payload. */
function packet(seq: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUIntLE(payload.length, 0, 3);
  head[3] = seq;
  return Buffer.concat([head, payload]);
}

function handshake(user: string): Buffer {
  const head = Buffer.alloc(32);
  head.writeUInt32LE(0x200 | 0x8000 | 0x80000, 0); // PROTOCOL_41, SECURE_CONNECTION, PLUGIN_AUTH
  head.writeUInt32LE(1 << 24, 4);
  head[8] = 33; // utf8
  return Buffer.concat([head, Buffer.from(`${user}\0`), Buffer.from([0]), Buffer.from('mysql_native_password\0')]);
}

/** Times connect, login and `SELECT 1` against `target`. Never rejects. */
export function probeDolt(target: DoltTarget | undefined, timeoutMs = TIMEOUT_MS): Promise<ProbeResult> {
  if (!target) {
    return Promise.resolve({ skipped: 'no Dolt server' });
  }
  const began = Date.now();
  return new Promise((resolve) => {
    const socket = net.connect(target.port, target.host);
    let buffer = Buffer.alloc(0);
    let state: 'greeting' | 'login' | 'query' = 'greeting';
    let done = false;
    const finish = (rest: { error?: string; refused?: string }): void => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve({ ms: Date.now() - began, ...rest });
    };
    const timer = setTimeout(() => finish({ error: 'timeout' }), timeoutMs);
    socket.on('error', (e: NodeJS.ErrnoException) => finish({ error: e.code ?? e.message }));
    socket.on('close', () => finish({ error: 'connection closed' }));
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (!done && buffer.length >= 4 && buffer.length >= 4 + buffer.readUIntLE(0, 3)) {
        const length = buffer.readUIntLE(0, 3);
        const seq = buffer[3];
        const body = buffer.subarray(4, 4 + length);
        buffer = buffer.subarray(4 + length);
        if (body[0] === 0xff) {
          // ERR: 0xff, 2-byte code, then the message.
          finish({ refused: `error ${body.length >= 3 ? body.readUInt16LE(1) : '?'}` });
        } else if (state === 'greeting') {
          state = 'login';
          socket.write(packet(seq + 1, handshake(target.user)));
        } else if (state === 'login' && body[0] === 0xfe) {
          socket.write(packet(seq + 1, Buffer.alloc(0))); // auth switch: an empty password is an empty answer
        } else if (state === 'login' && body[0] === 0x00) {
          state = 'query';
          socket.write(packet(0, Buffer.concat([Buffer.from([0x03]), Buffer.from('SELECT 1')])));
        } else if (state === 'query') {
          finish({});
        }
      }
    });
  });
}

/** Times writing, syncing and removing a 4 KiB file in `dir`. Never rejects. */
export function probeDisk(dir: string, timeoutMs = TIMEOUT_MS): Promise<ProbeResult> {
  const began = Date.now();
  const file = path.join(dir, `stall-probe-${process.pid}.tmp`);
  const write = async (): Promise<ProbeResult> => {
    await fs.promises.mkdir(dir, { recursive: true });
    const handle = await fs.promises.open(file, 'w');
    try {
      await handle.write(Buffer.alloc(4096));
      await handle.sync();
    } finally {
      await handle.close();
      await fs.promises.rm(file, { force: true });
    }
    return { ms: Date.now() - began };
  };
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ms: Date.now() - began, error: 'timeout' }), timeoutMs);
    write()
      .catch((e: NodeJS.ErrnoException) => ({ ms: Date.now() - began, error: e.code ?? e.message }))
      .then((result) => {
        clearTimeout(timer);
        resolve(result);
      });
  });
}
