'use strict';
// Sling a bead from a Claude Code session the user started (bw-gebv; docs/design/conventions.md#agent-sling-bw-gebv).
//   node scripts/dispatch/sling.js <bead-id>
// Connects to the pipe of the Beadweaver window open on this repo, sends one JSON line {bead, session?} and prints the
// host's one-line answer: started, queued, or refused with the cockpit's own reason. Exit 0 started/queued, 1 refused,
// 2 no Beadweaver window on this repo. BW_SLING_PIPE overrides the pipe (tests). No dependencies.
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

/** src/dispatch/agentSling.ts `normalizedRoot`; src/test/suite/dispatch/agentSling.test.ts holds the two together. */
function normalizedRoot(repoRoot, platform) {
  const p = path.resolve(repoRoot).replace(/\\/g, '/').replace(/\/+$/, '');
  return platform === 'win32' ? p.toLowerCase() : p;
}

/** src/dispatch/agentSling.ts `slingPipe`. */
function slingPipe(repoRoot, platform, tmpdir) {
  const key = crypto.createHash('sha1').update(normalizedRoot(repoRoot, platform)).digest('hex').slice(0, 12);
  return platform === 'win32' ? `\\\\.\\pipe\\beadweaver-sling-${key}` : path.posix.join(tmpdir, `beadweaver-sling-${key}.sock`);
}

/** The nearest directory from `from` upward that holds a `.beads` or `.git`: the repo the window is open on. */
function repoRootFrom(from) {
  let dir = path.resolve(from);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.beads')) || fs.existsSync(path.join(dir, '.git'))) {
      return dir;
    }
    const up = path.dirname(dir);
    if (up === dir) {
      return path.resolve(from);
    }
    dir = up;
  }
}

/** One request: the host's reply, or {none: true} when no window answers on the pipe. */
function request(pipe, req) {
  return new Promise((resolve) => {
    const sock = net.connect(pipe);
    let buf = '';
    let done = false;
    const finish = (v) => {
      if (!done) {
        done = true;
        sock.destroy();
        resolve(v);
      }
    };
    sock.on('connect', () => sock.write(JSON.stringify(req) + '\n'));
    sock.on('data', (d) => {
      buf += d;
      const i = buf.indexOf('\n');
      if (i >= 0) {
        try {
          finish({ reply: JSON.parse(buf.slice(0, i)) });
        } catch {
          finish({ reply: { status: 'refused', message: 'Beadweaver sent an unreadable answer.' } });
        }
      }
    });
    sock.on('error', () => finish({ none: true }));
    sock.on('close', () => finish({ reply: { status: 'refused', message: 'Beadweaver closed the connection without an answer; the window may have reloaded. Check the bead before trying again.' } }));
  });
}

/** Runs the CLI; returns {code, out}. `env`, `cwd` and `platform` are injectable for tests. */
async function main(argv, { env = process.env, cwd = process.cwd(), platform = process.platform, tmpdir = os.tmpdir() } = {}) {
  const id = argv[0];
  if (!id || argv.length !== 1) {
    return { code: 1, out: 'usage: node scripts/dispatch/sling.js <bead-id>' };
  }
  const pipe = env.BW_SLING_PIPE || slingPipe(repoRootFrom(cwd), platform, tmpdir);
  const session = env.BW_DISPATCHED_SESSION;
  const r = await request(pipe, { bead: id, ...(session ? { session } : {}) });
  if (r.none) {
    return { code: 2, out: `No Beadweaver window is open on this repo, so ${id} was not started. The user opens the repo in VS Code with Beadweaver and turns on beadweaver.dispatch.allowAgentSling.` };
  }
  const reply = r.reply;
  if (reply.status === 'started') {
    return { code: 0, out: `started ${id}` };
  }
  if (reply.status === 'queued') {
    return { code: 0, out: `queued ${id}` };
  }
  return { code: 1, out: `refused: ${reply.message}` };
}

if (require.main === module) {
  main(process.argv.slice(2)).then(({ code, out }) => {
    (code === 0 ? process.stdout : process.stderr).write(out + '\n');
    process.exitCode = code;
  });
}

module.exports = { main, slingPipe, normalizedRoot, repoRootFrom };
