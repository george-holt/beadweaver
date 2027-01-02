'use strict';

/*
 * Runs scripts/dispatch/handoff.js against a fake bd (its BW_HANDOFF_BD seam) whose store is one bead with the given
 * labels, and returns what the store holds afterwards. Shared by kit/test/test-handoff.js and
 * src/test/suite/dispatch/handoffParity.test.ts (bw-xncg.1). Not a test file itself (run-all.js runs test-*.js).
 * The fake bd's `show` returns acceptance criteria "one" (one criterion); `update` applies --set-metadata,
 * --add-label and --remove-label, counting each update as one write. DROP_LABELS=1 makes it ignore label changes.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FAKE_BD = `
const fs = require('fs'); const f = process.env.FAKE_BD_STORE; const a = process.argv.slice(2);
const st = JSON.parse(fs.readFileSync(f, 'utf8'));
if (a[0] === 'show') { console.log(JSON.stringify([{ acceptance_criteria: 'one', labels: st.labels, metadata: st.metadata }])); }
else {
  st.writes++;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--set-metadata') { const [k, ...v] = a[i + 1].split('='); st.metadata[k] = v.join('='); }
    if (process.env.DROP_LABELS) continue;
    if (a[i] === '--add-label' && !st.labels.includes(a[i + 1])) st.labels.push(a[i + 1]);
    if (a[i] === '--remove-label') st.labels = st.labels.filter((l) => l !== a[i + 1]);
  }
  fs.writeFileSync(f, JSON.stringify(st));
}
`;

/**
 * `script` is handoff.js's path; `labels` the bead's labels before; `handoff` the JSON submitted. Runs from a fresh
 * git repo with one commit beyond main, so a done handoff's branch check passes. Returns {status, stdout, stderr,
 * labels, metadata, writes}. `prepare(dir, git)` may reshape that repo first; it is called on bead/x.
 */
function runHandoffScript(script, labels, handoff, env = {}, prepare = undefined) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ho-labels-'));
  try {
    const git = (...a) => {
      const r = spawnSync('git', ['-C', dir, '-c', 'user.email=t@example.com', '-c', 'user.name=T', ...a], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`git ${a.join(' ')} failed: ${r.stderr || r.error}`);
      return r.stdout;
    };
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'base');
    git('checkout', '-q', '-b', 'bead/x');
    git('commit', '-q', '--allow-empty', '-m', 'work');
    if (prepare) prepare(dir, git);
    const store = path.join(os.tmpdir(), `${path.basename(dir)}-store.json`);
    const fakeBd = path.join(os.tmpdir(), `${path.basename(dir)}-bd.js`);
    const hf = path.join(os.tmpdir(), `${path.basename(dir)}-h.json`);
    fs.writeFileSync(store, JSON.stringify({ labels: [...labels], metadata: {}, writes: 0 }));
    fs.writeFileSync(fakeBd, FAKE_BD);
    fs.writeFileSync(hf, JSON.stringify(handoff));
    try {
      const r = spawnSync(process.execPath, [script, 'bw-x', hf], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, BW_HANDOFF_BD: fakeBd, FAKE_BD_STORE: store, ...env },
      });
      const st = JSON.parse(fs.readFileSync(store, 'utf8'));
      return { status: r.status, stdout: r.stdout, stderr: r.stderr, labels: st.labels, metadata: st.metadata, writes: st.writes };
    } finally {
      for (const f of [store, fakeBd, hf]) fs.rmSync(f, { force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { runHandoffScript };
