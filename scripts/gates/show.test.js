const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SHOW = path.join(__dirname, 'show.js');

// A stand-in for dist/bw.js: reads the fixture policy (FIXTURE_POLICY, a JSON file of {gate: mode} per layer) and prints what
// `bw gates show` would -- the team (repo) layer over the built-in default. The real reader is covered by bw.test.ts.
const STUB = `
const fs = require('node:fs');
const [, , verb, sub, gate, ...flags] = process.argv;
if (verb !== 'gates' || sub !== 'show') { process.stderr.write('bad verb'); process.exit(2); }
const policy = JSON.parse(fs.readFileSync(process.env.FIXTURE_POLICY, 'utf8'));
const defaults = { plan: 'human-before', launch: 'automatic', merge: 'human-before', afterMerge: 'automatic' };
const bead = flags.includes('--bead') ? policy.bead : undefined;
process.stdout.write((bead && bead[gate]) || (policy.team && policy.team[gate]) || defaults[gate]);
process.stdout.write('\\n');
`;

function fixture(policy) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-show-'));
  const bin = path.join(dir, 'bw.js');
  const policyFile = path.join(dir, 'policy.json');
  fs.writeFileSync(bin, STUB);
  fs.writeFileSync(policyFile, JSON.stringify(policy));
  return { dir, env: { ...process.env, BW_BIN: bin, FIXTURE_POLICY: policyFile } };
}

function run(args, env) {
  return spawnSync(process.execPath, [SHOW, ...args], { env, encoding: 'utf8' });
}

test('show.js plan prints human-before by default', (t) => {
  const f = fixture({});
  t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
  const r = run(['plan'], f.env);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, 'human-before\n');
});

test('show.js plan prints human-after when the team layer says so', (t) => {
  const f = fixture({ team: { plan: 'human-after' } });
  t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
  const r = run(['plan'], f.env);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, 'human-after\n');
});

test('show.js passes --bead through to bw', (t) => {
  const f = fixture({ bead: { plan: 'automatic' } });
  t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
  assert.strictEqual(run(['plan', '--bead', 'bw-x'], f.env).stdout, 'automatic\n');
  assert.strictEqual(run(['plan'], f.env).stdout, 'human-before\n');
});

test('show.js exits 2 on an unknown gate and 1 when bw cannot be run', (t) => {
  const f = fixture({});
  t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
  assert.strictEqual(run(['nope'], f.env).status, 2);
  assert.strictEqual(run(['plan', '--bead'], f.env).status, 2);
  const missing = run(['plan'], { ...f.env, BW_BIN: path.join(f.dir, 'absent.js') });
  assert.strictEqual(missing.status, 1);
  assert.match(missing.stderr, /could not read the plan gate/);
});
