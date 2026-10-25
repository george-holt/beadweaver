#!/usr/bin/env node
/**
 * Gathers an epic's close-out evidence bundle (bw-msxj.1; src/closeout/evidence.ts) into JSON.
 *
 *   node scripts/closeout/gather.js <epic-id> [--out <file-or-dir>] [--issues <beads.json>] [--repo <dir>]
 *
 * --out      where to write; a directory gets <epic-id>.closeout.json. Absent: the JSON goes to stdout.
 * --issues   read beads from a `bd list --all --json`-shaped file instead of bd (fixtures, offline runs).
 * --repo     the checkout docs/demos and docs/design are read from, and bd runs in. Default: this repo.
 *
 * Needs the compiled module: run `npm run compile:tests` first (it builds out/).
 */

const fs = require('fs');
const path = require('path');
const { gatherEvidence, sourceFromBeads } = require('../../out/closeout/evidence');

const USAGE = 'usage: gather.js <epic-id> [--out <file-or-dir>] [--issues <beads.json>] [--repo <dir>]';

function parseArgs(argv) {
  const opts = { epic: undefined, out: undefined, issues: undefined, repo: path.resolve(__dirname, '..', '..') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' || a === '--issues' || a === '--repo') {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = a === '--repo' ? path.resolve(v) : v;
    } else if (a.startsWith('--')) {
      throw new Error(`unknown option ${a}`);
    } else if (opts.epic === undefined) {
      opts.epic = a;
    } else {
      throw new Error(`unexpected argument ${a}`);
    }
  }
  if (!opts.epic) throw new Error('missing <epic-id>');
  return opts;
}

/** A BeadSource over the bd CLI, run in `repo`. Read-only: `bd show` and `bd list`. */
function bdSource(repo) {
  const { spawnSync } = require('child_process'); // only here, so a fixture run never starts a process
  const bd = (args) => {
    const r = spawnSync('bd', [...args, '--json'], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true, shell: process.platform === 'win32' });
    if (r.status !== 0) throw new Error(`bd ${args.join(' ')} failed (exit ${r.status}): ${(r.stderr || '').trim()}`);
    return JSON.parse(r.stdout);
  };
  const shown = new Map();
  return {
    show(id) {
      if (!shown.has(id)) {
        let bead;
        try {
          [bead] = bd(['show', id]);
        } catch {
          bead = undefined; // an unreadable or unknown id: absent, as the source contract says
        }
        shown.set(id, bead);
      }
      return shown.get(id);
    },
    children: (id) => bd(['list', '--parent', id, '--all', '--flat', '--limit', '0']),
  };
}

function main(argv, io = { log: (m) => console.log(m), error: (m) => console.error(m) }) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    io.error(`${e.message}\n${USAGE}`);
    return 2;
  }
  try {
    const source = opts.issues ? sourceFromBeads(JSON.parse(fs.readFileSync(opts.issues, 'utf8'))) : bdSource(opts.repo);
    const bundle = gatherEvidence(opts.epic, source, { repoRoot: opts.repo });
    const json = JSON.stringify(bundle, null, 2) + '\n';
    if (!opts.out) {
      io.log(json);
      return 0;
    }
    const file = fs.existsSync(opts.out) && fs.statSync(opts.out).isDirectory() ? path.join(opts.out, `${opts.epic}.closeout.json`) : opts.out;
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, json);
    io.log(`wrote ${file}`);
    return 0;
  } catch (e) {
    io.error(`${opts.epic}: ${e.message}`);
    return 1;
  }
}

module.exports = { main, parseArgs };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
