'use strict';
// Run: node --test scripts/dispatch/handoff.test.js
const test = require('node:test');
const assert = require('node:assert');
const { criteriaOf, validateHandoff, metadataArgs } = require('./handoff.js');

const ATTEMPT = { command: 'npm test', exit: 1, output_tail: '1 failing' };
const AC ='1. rejects malformed handoff\n2. rejects missing ac_evidence entry';

// contract 6 (bw-bmtp.1): a blocked or needs-input handoff carries a structured decision instead
// of a free-text question, so the human sees the ask, 2-4 options with consequences, and a
// recommendation, never an engineering log.
const DECISION = {
  ask: 'Folding cuts the widest row from about 5,000px to about 2,400px; the original under-2,000px target isn\'t reached because the rest is real cross-epic structure, not noise.',
  options: [
    { label: 'Lower AC2 to <2,500px', consequence: 'Ships today; the graph reads clearly, just not as narrow as first asked.' },
    { label: 'Tighten ELK spacing further', consequence: 'Closes the gap, but makes every dependency graph in the app denser and harder to scan.' },
    { label: 'Reshape the test fixture', consequence: 'The number improves without changing what a real repo\'s graph looks like.' },
  ],
  recommendation: { option: 'Lower AC2 to <2,500px', why: 'Ships a working improvement today without a readability regression elsewhere.' },
};

function good(over = {}) {
  return {
    outcome: 'done',
    summary: 'Built it.',
    tests_touched: [],
    handoff: 'Nothing stuck; next is merge.',
    ac_evidence: [
      { criterion: 1, met: true, evidence: 'node --test: handoff.test.js "malformed" pass' },
      { criterion: 2, met: true, evidence: 'node --test: "missing entry" pass' },
    ],
    ...over,
  };
}

test('criteriaOf splits non-blank lines and strips list markers', () => {
  assert.deepStrictEqual(criteriaOf(AC), ['rejects malformed handoff', 'rejects missing ac_evidence entry']);
  assert.deepStrictEqual(criteriaOf('- a\n\n* b\n'), ['a', 'b']);
  assert.deepStrictEqual(criteriaOf('one paragraph; two clauses'), ['one paragraph; two clauses']);
  assert.deepStrictEqual(criteriaOf(''), []);
  // bw-xmqt: inline numbering is several criteria; a version number or a plain paragraph is one.
  assert.deepStrictEqual(criteriaOf('1. a 2. b 3. c'), ['a', 'b', 'c']);
  assert.deepStrictEqual(criteriaOf('keep version 1.2 working'), ['keep version 1.2 working']);
  assert.deepStrictEqual(criteriaOf(undefined), []);
});

test('bw-cwtp.5: a criterion with a " Checked by:" part is one criterion', () => {
  const a = 'A parked merge shows a banner. Checked by: `npm test` exit 0; decisionHtml.test.ts.';
  const b = '[review] Is it clear? Yes if it is. No if not.';
  assert.deepStrictEqual(criteriaOf(a), [a]);
  assert.deepStrictEqual(criteriaOf(`${a}\n${b}`), [a, b]);
});

test('a well-formed handoff is accepted', () => {
  assert.deepStrictEqual(validateHandoff(good(), AC), []);
});

test('malformed handoff is rejected', () => {
  const bad = (h) => validateHandoff(h, AC);
  assert.ok(bad(null).length > 0);
  assert.ok(bad([]).length > 0);
  assert.ok(bad(good({ outcome: 'finished' })).some((e) => /outcome/.test(e)));
  assert.ok(bad(good({ summary: '  ' })).some((e) => /summary/.test(e)));
  assert.ok(bad(good({ handoff: undefined })).some((e) => /handoff/.test(e)));
  assert.ok(bad(good({ tests_touched: 'none' })).some((e) => /tests_touched/.test(e)));
  assert.ok(bad(good({ tests_touched: [{ test: 'a.test.ts', reason: '' }] })).some((e) => /tests_touched\[0\]/.test(e)));
  assert.ok(bad(good({ ac_evidence: 'ok' })).some((e) => /ac_evidence/.test(e)));
});

test('unknown keys are rejected', () => {
  assert.ok(validateHandoff(good({ extra: 1 }), AC).some((e) => /extra/.test(e)));
});

test('decision is required when outcome is blocked or needs-input (contract 6, bw-bmtp.1)', () => {
  assert.ok(validateHandoff(good({ outcome: 'blocked' }), AC).some((e) => /decision is required/.test(e)));
  assert.ok(validateHandoff(good({ outcome: 'needs-input' }), AC).some((e) => /decision is required/.test(e)));
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: DECISION }), AC), []);
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'needs-input', decision: DECISION }), AC), []);
});

test('decision may not be present when outcome is done', () => {
  assert.ok(validateHandoff(good({ decision: DECISION }), AC).some((e) => /decision may not be present/.test(e)));
});

test('question remains optional (legacy field); a needs-input handoff no longer requires it', () => {
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'needs-input', decision: DECISION }), AC), [], 'no question needed');
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'needs-input', decision: DECISION, question: 'Which dir?' }), AC), [], 'question may still ride along');
  assert.ok(validateHandoff(good({ outcome: 'needs-input', decision: DECISION, question: '  ' }), AC).some((e) => /question/.test(e)), 'but a present one must be non-empty');
});

test('decision must be an object', () => {
  for (const bad of [null, [], 'a decision', 1]) {
    assert.ok(validateHandoff(good({ outcome: 'blocked', decision: bad }), AC).some((e) => /decision/.test(e)));
  }
});

test('decision rejects unknown keys', () => {
  assert.ok(validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, extra: 1 } }), AC).some((e) => /decision.*unknown key "extra"/.test(e)));
});

test('decision.ask must be a non-empty string of at most 30 words', () => {
  const bad = (ask) => validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, ask } }), AC);
  assert.ok(bad('').some((e) => /decision\.ask/.test(e)));
  assert.ok(bad(undefined).some((e) => /decision\.ask/.test(e)));
  assert.ok(bad(Array(31).fill('word').join(' ')).some((e) => /decision\.ask/.test(e)));
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, ask: Array(30).fill('word').join(' ') } }), AC), []);
});

test('decision.options must be an array of 2-4 options', () => {
  const bad = (options) => validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, options } }), AC);
  assert.ok(bad(undefined).some((e) => /decision\.options/.test(e)));
  assert.ok(bad([DECISION.options[0]]).some((e) => /decision\.options/.test(e)), 'only 1 option');
  assert.ok(bad(Array(5).fill(DECISION.options[0])).some((e) => /decision\.options/.test(e)), '5 options');
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, options: DECISION.options.slice(0, 2), recommendation: DECISION.recommendation } }), AC), []);
});

test('each option needs {label (<=6 words), consequence (<=25 words)}, no other keys', () => {
  const withOption = (o) => good({ outcome: 'blocked', decision: { ...DECISION, options: [o, DECISION.options[1]], recommendation: { option: o.label, why: DECISION.recommendation.why } } });
  const bad = (o) => validateHandoff(withOption(o), AC);
  assert.ok(bad({ label: '', consequence: 'x' }).some((e) => /options\[0\]\.label/.test(e)));
  assert.ok(bad({ label: Array(7).fill('w').join(' '), consequence: 'x' }).some((e) => /options\[0\]\.label/.test(e)), '7 words');
  assert.ok(bad({ label: 'ok', consequence: '' }).some((e) => /options\[0\]\.consequence/.test(e)));
  assert.ok(bad({ label: 'ok', consequence: Array(26).fill('w').join(' ') }).some((e) => /options\[0\]\.consequence/.test(e)), '26 words');
  assert.ok(bad({ label: 'ok', consequence: 'x', extra: 1 }).some((e) => /options\[0\].*unknown key "extra"/.test(e)));
  assert.deepStrictEqual(validateHandoff(withOption({ label: 'ok', consequence: Array(25).fill('w').join(' ') }), AC), []);
});

test('decision.recommendation is required: {option naming an existing label, why (<=25 words)}', () => {
  const bad = (recommendation) => validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, recommendation } }), AC);
  assert.ok(bad(undefined).some((e) => /decision\.recommendation/.test(e)));
  assert.ok(bad(null).some((e) => /decision\.recommendation/.test(e)));
  assert.ok(bad({ option: 'Not a real label', why: 'x' }).some((e) => /recommendation\.option/.test(e)), 'must name an existing option label');
  assert.ok(bad({ option: DECISION.options[0].label, why: '' }).some((e) => /recommendation\.why/.test(e)));
  assert.ok(bad({ option: DECISION.options[0].label, why: Array(26).fill('w').join(' ') }).some((e) => /recommendation\.why/.test(e)), '26 words');
  assert.ok(bad({ option: DECISION.options[0].label, why: 'x', extra: 1 }).some((e) => /recommendation.*unknown key "extra"/.test(e)));
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, recommendation: { option: DECISION.options[0].label, why: Array(25).fill('w').join(' ') } } }), AC), []);
});

test('decision.if_unanswered is optional, a non-empty string when present', () => {
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: DECISION }), AC), [], 'omitted is fine');
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, if_unanswered: 'Ship the <2,500px version at the next verify pass.' } }), AC), []);
  assert.ok(validateHandoff(good({ outcome: 'blocked', decision: { ...DECISION, if_unanswered: '  ' } }), AC).some((e) => /if_unanswered/.test(e)));
});

test('a legacy handoff metadata shape (question only, no decision) still reads back; a new write without decision is refused (bw-bmtp.1 AC2)', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ho-legacy-'));
  try {
    const store = path.join(dir, 'store.json');
    const fakeBd = path.join(dir, 'fakebd.js');
    // Seeds the store with legacy metadata (question, no decision) before any new write.
    fs.writeFileSync(store, JSON.stringify({ metadata: { outcome: 'needs-input', question: 'Which dir?' } }));
    fs.writeFileSync(fakeBd, `
const fs = require('fs'); const f = ${JSON.stringify(store)}; const a = process.argv.slice(2);
const st = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { metadata: {} };
if (a[0] === 'show') { console.log(JSON.stringify([{ acceptance_criteria: 'one', metadata: st.metadata }])); }
else { for (let i = 0; i < a.length; i++) if (a[i] === '--set-metadata') { const [k, ...v] = a[i + 1].split('='); st.metadata[k] = v.join('='); } fs.writeFileSync(f, JSON.stringify(st)); }
`);
    const run = (h) => {
      const hf = path.join(dir, `h-${Math.random()}.json`);
      fs.writeFileSync(hf, JSON.stringify(h));
      return spawnSync(process.execPath, [path.join(__dirname, 'handoff.js'), 'bw-x', hf], { encoding: 'utf8', env: { ...process.env, BW_HANDOFF_BD: fakeBd } });
    };
    // Reading the legacy-shaped store back (via bd show, as the fake bd does) does not error.
    const legacy = JSON.parse(fs.readFileSync(store, 'utf8'));
    assert.strictEqual(legacy.metadata.question, 'Which dir?');
    assert.strictEqual(legacy.metadata.decision, undefined);
    // A new blocked handoff with no decision is refused; the legacy metadata is left untouched.
    const refused = run({ outcome: 'blocked', summary: 's', handoff: 'h', tests_touched: [], ac_evidence: [{ criterion: 1, met: false, evidence: 'e', attempt: ATTEMPT }] });
    assert.strictEqual(refused.status, 1, refused.stdout);
    assert.match(refused.stderr, /decision is required/);
    assert.strictEqual(JSON.parse(fs.readFileSync(store, 'utf8')).metadata.question, 'Which dir?', 'legacy metadata untouched by the refused write');
    // A new blocked handoff with a decision is accepted and reads back.
    const ok = run({ outcome: 'blocked', summary: 's', handoff: 'h', tests_touched: [], decision: DECISION, ac_evidence: [{ criterion: 1, met: false, evidence: 'e', attempt: ATTEMPT }] });
    assert.strictEqual(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /read back/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing per-criterion ac_evidence entry is rejected', () => {
  const errs = validateHandoff(good({ ac_evidence: [good().ac_evidence[0]] }), AC);
  assert.ok(errs.some((e) => /criterion 2/.test(e)), errs.join('; '));
});

test('ac_evidence entries: duplicate, out of range, empty evidence are rejected', () => {
  const e1 = good().ac_evidence[0];
  assert.ok(validateHandoff(good({ ac_evidence: [e1, e1] }), AC).some((e) => /duplicate/.test(e)));
  assert.ok(validateHandoff(good({ ac_evidence: [e1, { ...e1, criterion: 3 }] }), AC).some((e) => /no such criterion/.test(e)));
  assert.ok(validateHandoff(good({ ac_evidence: [e1, { criterion: 2, met: true, evidence: '' }] }), AC).some((e) => /evidence/.test(e)));
  assert.ok(validateHandoff(good({ ac_evidence: [e1, { criterion: 2, evidence: 'x' }] }), AC).some((e) => /met/.test(e)));
});

test('done with a not-met criterion is rejected; blocked may record it', () => {
  const ev = [good().ac_evidence[0], { criterion: 2, met: false, evidence: 'could not do it: X', attempt: ATTEMPT }];
  assert.ok(validateHandoff(good({ ac_evidence: ev }), AC).some((e) => /not met/.test(e)));
  assert.deepStrictEqual(validateHandoff(good({ outcome: 'blocked', decision: DECISION, ac_evidence: ev }), AC), []);
});

test('a met:false entry needs attempt {command, exit, output_tail}; a met:true entry may omit it (bw-cemq AC2)', () => {
  const unmet = (extra) => good({ outcome: 'blocked', decision: DECISION, ac_evidence: [good().ac_evidence[0], { criterion: 2, met: false, evidence: 'x', ...extra }] });
  const errs = (h) => validateHandoff(h, AC);
  assert.ok(errs(unmet({})).some((e) => /attempt/.test(e)), 'no attempt');
  assert.ok(errs(unmet({ attempt: { command: '', exit: 1, output_tail: 'x' } })).some((e) => /attempt\.command/.test(e)));
  assert.ok(errs(unmet({ attempt: { command: 'npm test', exit: '1', output_tail: 'x' } })).some((e) => /attempt\.exit/.test(e)));
  assert.ok(errs(unmet({ attempt: { command: 'npm test', exit: 1 } })).some((e) => /attempt\.output_tail/.test(e)));
  assert.ok(errs(unmet({ attempt: { command: 'npm test', exit: 1, output_tail: 'x', extra: 1 } })).some((e) => /extra/.test(e)));
  assert.deepStrictEqual(errs(unmet({ attempt: ATTEMPT })), []);
  assert.deepStrictEqual(errs(unmet({ attempt: { command: 'npm test', exit: 0, output_tail: '' } })), [], 'exit 0 and empty output are an attempt');
  assert.deepStrictEqual(errs(good()), [], 'met:true needs no attempt');
});

test('a criterion naming a backticked command needs check {command, exit} on its met entry (bw-phxb.9 AC1)', () => {
  const ac = '1. greet.py has a line\n2. `npm run demo:verify-graph` exits 0';
  const ev = (extra) => good({ ac_evidence: [good().ac_evidence[0], { criterion: 2, met: true, evidence: 'ran it', ...extra }] });
  const errs = (h) => validateHandoff(h, ac);
  assert.ok(errs(ev({})).some((e) => /check/.test(e) && /ac_evidence\[1\]/.test(e)), 'no check');
  assert.ok(errs(ev({ check: { command: '', exit: 0 } })).some((e) => /check\.command/.test(e)));
  assert.ok(errs(ev({ check: { command: 'npm run demo:verify-graph', exit: '0' } })).some((e) => /check\.exit/.test(e)));
  assert.ok(errs(ev({ check: { command: 'x', exit: 0, output_tail: '' } })).some((e) => /output_tail/.test(e)));
  assert.deepStrictEqual(errs(ev({ check: { command: 'npm run demo:verify-graph', exit: 0 } })), []);
  assert.deepStrictEqual(errs(ev({ check: { command: 'npm run demo:verify-graph', exit: 2 } })), [], 'a nonzero exit is recorded, not judged here');
  assert.deepStrictEqual(validateHandoff(good(), AC), [], 'a criterion without backticks needs no check');
});

test('a met:false entry for a command criterion carries attempt, not check', () => {
  const ac = '1. a\n2. `npm test` passes';
  const h = good({ outcome: 'blocked', decision: DECISION, ac_evidence: [good().ac_evidence[0], { criterion: 2, met: false, evidence: 'x', attempt: ATTEMPT }] });
  assert.deepStrictEqual(validateHandoff(h, ac), []);
});

// bw-msxj.14: optional points (bullets for the Merge screen's card) and media (branch-relative image/video paths shown under the criterion).
test('an ac_evidence entry may carry points (array of strings) and media (array of relative paths)', () => {
  const h = good({ ac_evidence: [{ ...good().ac_evidence[0], points: ['a', 'b'], media: ['docs/demos/bw-x/shot.png'] }, good().ac_evidence[1]] });
  assert.deepStrictEqual(validateHandoff(h, AC), []);
});

test('points and media of the wrong type are rejected', () => {
  const entry = (extra) => good({ ac_evidence: [{ ...good().ac_evidence[0], ...extra }, good().ac_evidence[1]] });
  for (const points of ['a', [1], [''], {}]) {
    assert.ok(validateHandoff(entry({ points }), AC).some((e) => /ac_evidence\[0\]\.points/.test(e)), `points ${JSON.stringify(points)}`);
  }
  for (const media of ['x.png', [3], [''], ['/abs/x.png'], ['C:/x.png'], ['../x.png']]) {
    assert.ok(validateHandoff(entry({ media }), AC).some((e) => /ac_evidence\[0\]\.media/.test(e)), `media ${JSON.stringify(media)}`);
  }
});

test('main writes points and media inside ac_evidence and they read back from the store', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ho-'));
  try {
    const store = path.join(dir, 'store.json');
    const fakeBd = path.join(dir, 'fakebd.js');
    fs.writeFileSync(fakeBd, `
const fs = require('fs'); const f = ${JSON.stringify(store)}; const a = process.argv.slice(2);
const st = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { metadata: {} };
if (a[0] === 'show') { console.log(JSON.stringify([{ acceptance_criteria: 'one', metadata: st.metadata }])); }
else { for (let i = 0; i < a.length; i++) if (a[i] === '--set-metadata') { const [k, ...v] = a[i + 1].split('='); st.metadata[k] = v.join('='); } fs.writeFileSync(f, JSON.stringify(st)); }
`);
    const hf = path.join(dir, 'h.json');
    const entry = { criterion: 1, met: false, evidence: 'e', attempt: ATTEMPT, points: ['first point', 'second point'], media: ['docs/demos/bw-x/a.png'] };
    fs.writeFileSync(hf, JSON.stringify({ outcome: 'blocked', summary: 's', handoff: 'h', tests_touched: [], decision: DECISION, ac_evidence: [entry] }));
    const r = spawnSync(process.execPath, [path.join(__dirname, 'handoff.js'), 'bw-x', hf], { encoding: 'utf8', env: { ...process.env, BW_HANDOFF_BD: fakeBd } });
    assert.strictEqual(r.status, 0, r.stderr);
    const back = JSON.parse(JSON.parse(fs.readFileSync(store, 'utf8')).metadata.ac_evidence);
    assert.deepStrictEqual(back[0].points, entry.points);
    assert.deepStrictEqual(back[0].media, entry.media);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a bead with no acceptance criteria cannot be handed off', () => {
  assert.ok(validateHandoff(good({ ac_evidence: [] }), '').some((e) => /acceptance criteria/.test(e)));
});

test('metadataArgs emits one --set-metadata per present key, structured values as JSON', () => {
  const args = metadataArgs(good());
  assert.deepStrictEqual(args.filter((a) => a !== '--set-metadata').map((a) => a.split('=')[0]),
    ['outcome', 'summary', 'tests_touched', 'handoff', 'ac_evidence', 'handoff_at']);
  const ev = args.find((a) => a.startsWith('ac_evidence='));
  assert.deepStrictEqual(JSON.parse(ev.slice('ac_evidence='.length)), good().ac_evidence);
  assert.ok(args.includes('outcome=done'));
});

test('metadataArgs stamps handoff_at with the given time (bw-rzuv.2 AC2)', () => {
  assert.ok(metadataArgs(good(), '2026-10-08T10:05:00.000Z').includes('handoff_at=2026-10-08T10:05:00.000Z'));
  assert.ok(metadataArgs(good()).some((a) => /^handoff_at=\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(a)), 'defaults to now, ISO UTC');
});

test('a handoff may not supply handoff_at itself', () => {
  assert.ok(validateHandoff(good({ handoff_at: '2000-01-01T00:00:00Z' }), AC).some((e) => /unknown key "handoff_at"/.test(e)));
});

test('main writes handoff_at and reads it back; a missing read-back is reported (bw-rzuv.2 AC2)', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ho-'));
  try {
    const store = path.join(dir, 'store.json');
    const fakeBd = path.join(dir, 'fakebd.js');
    fs.writeFileSync(fakeBd, `
const fs = require('fs'); const f = ${JSON.stringify(store)}; const a = process.argv.slice(2);
const st = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { metadata: {} };
if (a[0] === 'show') { console.log(JSON.stringify([{ acceptance_criteria: 'one', metadata: st.metadata }])); }
else { for (let i = 0; i < a.length; i++) if (a[i] === '--set-metadata') { const [k, ...v] = a[i + 1].split('='); if (k !== process.env.DROP) st.metadata[k] = v.join('='); } fs.writeFileSync(f, JSON.stringify(st)); }
`);
    const hf = path.join(dir, 'h.json');
    fs.writeFileSync(hf, JSON.stringify({ outcome: 'blocked', summary: 's', handoff: 'h', tests_touched: [], decision: DECISION, ac_evidence: [{ criterion: 1, met: false, evidence: 'e', attempt: ATTEMPT }] }));
    const run = (env) => spawnSync(process.execPath, [path.join(__dirname, 'handoff.js'), 'bw-x', hf], { encoding: 'utf8', env: { ...process.env, BW_HANDOFF_BD: fakeBd, ...env } });
    const ok = run({});
    assert.strictEqual(ok.status, 0, ok.stderr);
    assert.match(JSON.parse(fs.readFileSync(store, 'utf8')).metadata.handoff_at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    assert.match(ok.stdout, /handoff_at/);
    fs.rmSync(store);
    const dropped = run({ DROP: 'handoff_at' });
    assert.strictEqual(dropped.status, 1);
    assert.match(dropped.stderr, /read-back is missing: handoff_at/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const { branchErrors } = require('./handoff.js');

test('done is refused when the worktree is dirty, naming the files', () => {
  const errs = branchErrors('done', { porcelain: ' M src/a.ts\n?? notes.txt\n', ahead: 2 });
  assert.ok(errs.some((e) => /src\/a\.ts/.test(e) && /notes\.txt/.test(e)), errs.join('; '));
});

test('done is refused when the branch has no commits beyond main', () => {
  const errs = branchErrors('done', { porcelain: '', ahead: 0 });
  assert.ok(errs.some((e) => /no commits/.test(e)), errs.join('; '));
});

test('done with a clean branch ahead of main is accepted', () => {
  assert.deepStrictEqual(branchErrors('done', { porcelain: '', ahead: 1 }), []);
});

test('blocked and needs-input handoffs ignore branch state', () => {
  for (const o of ['blocked', 'needs-input']) {
    assert.deepStrictEqual(branchErrors(o, { porcelain: ' M x\n', ahead: 0 }), []);
  }
});

test('inspectBranch reads a real worktree: dirty, untracked, ahead count', () => {
  const { execFileSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { inspectBranch } = require('./handoff.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-'));
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  git('init', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a'), '1');
  git('add', '.'); git('commit', '-m', 'base');
  git('checkout', '-b', 'bead/x');
  let s = inspectBranch(dir, 'main');
  assert.strictEqual(s.ahead, 0);
  assert.strictEqual(s.porcelain, '');
  fs.writeFileSync(path.join(dir, 'b'), '2');
  assert.match(inspectBranch(dir, 'main').porcelain, /\?\? b/);
  git('add', '.'); git('commit', '-m', 'work');
  s = inspectBranch(dir, 'main');
  assert.strictEqual(s.ahead, 1);
  assert.strictEqual(s.porcelain, '');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inspectBranch leaves out untracked device files, which the Linux sandbox lays over the worktree (bw-dhns.7)', () => {
  const { execFileSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { inspectBranch } = require('./handoff.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-'));
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  git('init', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a'), '1');
  git('add', '.'); git('commit', '-m', 'base');
  fs.writeFileSync(path.join(dir, '.bashrc'), '');
  fs.writeFileSync(path.join(dir, 'forgotten'), '');
  const device = (file) => path.basename(file) === '.bashrc'; // a test cannot make a device node
  assert.strictEqual(inspectBranch(dir, 'main', undefined, device).porcelain, '?? forgotten\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inspectBranch ignores the handoff file itself, even alone in an untracked directory (bw-zsxb)', () => {
  const { execFileSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { inspectBranch } = require('./handoff.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-'));
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  git('init', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a'), '1');
  git('add', '.'); git('commit', '-m', 'base');
  fs.mkdirSync(path.join(dir, '.beads'));
  const own = path.join(dir, '.beads', 'handoff-x.json');
  fs.writeFileSync(own, '{}');
  assert.strictEqual(inspectBranch(dir, 'main', own).porcelain, '');
  fs.writeFileSync(path.join(dir, '.beads', 'other.txt'), 'x');
  assert.match(inspectBranch(dir, 'main', own).porcelain, /other\.txt/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// [review] criteria (bw-svkc): the bead's author marks a criterion a human judges at Merge.
const { reviewCriteriaOf } = require('./handoff.js');
const RAC = '1. rejects malformed handoff\n2. [review] the screenshot shows the badge';
const rgood = (extra = {}, over = {}) => good({
  ac_evidence: [good().ac_evidence[0], { criterion: 2, met: true, evidence: 'ran the demo', review: 'judge docs/x/badge.png', ...extra }],
  ...over,
});

test('reviewCriteriaOf lists the 1-based numbers whose text starts with [review] after the marker', () => {
  assert.deepStrictEqual(reviewCriteriaOf(RAC), [2]);
  assert.deepStrictEqual(reviewCriteriaOf('- [review] a\n* b\n3) [review]c\n[review] d'), [1, 3, 4]);
  assert.deepStrictEqual(reviewCriteriaOf('a [review] b'), [], 'only at the start');
  assert.deepStrictEqual(reviewCriteriaOf(undefined), []);
});

test('done is accepted when non-[review] criteria are met and the [review] entry carries review (bw-svkc AC1)', () => {
  assert.deepStrictEqual(validateHandoff(rgood(), RAC), []);
});

test('a [review] entry without non-empty review is rejected', () => {
  assert.ok(validateHandoff(rgood({ review: undefined }), RAC).some((e) => /review/.test(e) && /ac_evidence\[1\]/.test(e)));
  assert.ok(validateHandoff(rgood({ review: '  ' }), RAC).some((e) => /review/.test(e)));
});

test('review on a non-[review] criterion is rejected', () => {
  const h = good({ ac_evidence: [{ ...good().ac_evidence[0], review: 'look' }, good().ac_evidence[1]] });
  assert.ok(validateHandoff(h, AC).some((e) => /ac_evidence\[0\]/.test(e) && /not a \[review\] criterion/.test(e)));
});

test('met:false still rules out done, for a [review] criterion too', () => {
  const h = rgood({ met: false, attempt: ATTEMPT });
  assert.ok(validateHandoff(h, RAC).some((e) => /not met/.test(e)));
  assert.deepStrictEqual(validateHandoff({ ...h, outcome: 'blocked', decision: DECISION }, RAC), []);
});

test('a [review] criterion naming a command still needs check on its met entry', () => {
  const ac = '1. a\n2. [review] `npm run demo` output looks right';
  assert.ok(validateHandoff(rgood(), ac).some((e) => /check/.test(e)));
  assert.deepStrictEqual(validateHandoff(rgood({ check: { command: 'npm run demo', exit: 0 } }), ac), []);
});

// [after-merge] criteria (contract 7, bw-jjmt): a human step only possible once the queue has merged.
const { afterMergeCriteriaOf, CONTRACT: CONTRACT_NOW } = require('./handoff.js');
const AMAC = '1. rejects malformed handoff\n2. [after-merge] open the live window and see the worktree gone';
const amgood = (extra = {}, outcome = 'done') => good({
  outcome,
  ac_evidence: [good().ac_evidence[0], { criterion: 2, met: true, evidence: 'merge-path test passes', after_merge: 'open VS Code after the merge; the bead worktree folder is gone', ...extra }],
});

test('contract is 8 and after-merge criteria are numbered like review ones (bw-jjmt AC3)', () => {
  assert.strictEqual(CONTRACT_NOW, 8);
  assert.deepStrictEqual(afterMergeCriteriaOf(AMAC), [2]);
  assert.deepStrictEqual(afterMergeCriteriaOf('- [after-merge] a\n* b\n3) [After-Merge]c'), [1, 3]);
  assert.deepStrictEqual(afterMergeCriteriaOf('a [after-merge] b'), [], 'only at the start');
  assert.deepStrictEqual(afterMergeCriteriaOf(undefined), []);
});

test('done is accepted when the [after-merge] entry is met with after_merge (bw-jjmt AC3)', () => {
  assert.deepStrictEqual(validateHandoff(amgood(), AMAC), []);
});

test('an [after-merge] entry without a non-empty after_merge is rejected', () => {
  assert.ok(validateHandoff(amgood({ after_merge: undefined }), AMAC).some((e) => /after_merge/.test(e) && /ac_evidence\[1\]/.test(e)));
  assert.ok(validateHandoff(amgood({ after_merge: '  ' }), AMAC).some((e) => /after_merge/.test(e)));
});

test('after_merge on any other criterion is rejected', () => {
  const h = good({ ac_evidence: [{ ...good().ac_evidence[0], after_merge: 'look' }, good().ac_evidence[1]] });
  assert.ok(validateHandoff(h, AC).some((e) => /ac_evidence\[0\]/.test(e) && /not an \[after-merge\] criterion/.test(e)));
  const r = good({ ac_evidence: [good().ac_evidence[0], { criterion: 2, met: true, evidence: 'x', review: 'judge', after_merge: 'look' }] });
  assert.ok(validateHandoff(r, '1. a\n2. [review] b').some((e) => /not an \[after-merge\] criterion/.test(e)));
});

test('met:false still rules out done for an [after-merge] criterion', () => {
  const h = amgood({ met: false, attempt: ATTEMPT, after_merge: undefined });
  assert.ok(validateHandoff(h, AMAC).some((e) => /not met, so outcome cannot be done/.test(e)));
});

test('handoff.js and the kit share one validator, so Submit and a dispatched session cannot disagree (bw-rdcs.20)', () => {
  const shared = require('../../kit/hooks/lib/handoff.js');
  const script = require('./handoff.js');
  for (const name of ['validateHandoff', 'branchErrors', 'inspectBranch', 'metadataArgs', 'criteriaOf', 'reviewCriteriaOf', 'afterMergeCriteriaOf']) {
    assert.strictEqual(script[name], shared[name], name);
  }
  assert.strictEqual(script.CONTRACT, shared.CONTRACT);
});

test('the vsix keeps the shared validator handoff.js requires: kit/** is ignored, then kit/hooks/lib/handoff.js is un-ignored (bw-rdcs.20)', () => {
  const lines = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', '.vscodeignore'), 'utf8').split(/\r?\n/);
  const ignored = lines.indexOf('kit/**');
  const kept = lines.indexOf('!kit/hooks/lib/handoff.js');
  assert.ok(ignored >= 0 && kept > ignored, `kit/** at ${ignored}, un-ignore at ${kept}`);
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, 'handoff.js'), 'utf8'), /require\('\.\.\/\.\.\/kit\/hooks\/lib\/handoff\.js'\)/);
});

test('bw-ktag AC5: a done handoff from a repo whose default branch is master measures the branch against master', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ho-master-'));
  try {
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo);
    const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
    git('init', '-q', '-b', 'master');
    fs.writeFileSync(path.join(repo, 'a'), '1');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'bead/x');
    fs.writeFileSync(path.join(repo, 'b'), '2');
    git('add', '.');
    git('commit', '-q', '-m', 'work');
    const store = path.join(dir, 'store.json');
    const fakeBd = path.join(dir, 'fakebd.js');
    fs.writeFileSync(fakeBd, `
const fs = require('fs'); const f = ${JSON.stringify(store)}; const a = process.argv.slice(2);
const st = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { metadata: {} };
if (a[0] === 'show') { console.log(JSON.stringify([{ acceptance_criteria: 'one', labels: [], metadata: st.metadata }])); }
else { for (let i = 0; i < a.length; i++) if (a[i] === '--set-metadata') { const [k, ...v] = a[i + 1].split('='); st.metadata[k] = v.join('='); } fs.writeFileSync(f, JSON.stringify(st)); }
`);
    const hf = path.join(dir, 'h.json');
    fs.writeFileSync(hf, JSON.stringify({ outcome: 'done', summary: 's', handoff: 'h', tests_touched: [], ac_evidence: [{ criterion: 1, met: true, evidence: 'e' }] }));
    const r = spawnSync(process.execPath, [path.join(__dirname, 'handoff.js'), 'bw-x', hf], { cwd: repo, encoding: 'utf8', env: { ...process.env, BW_HANDOFF_BD: fakeBd } });
    assert.doesNotMatch(r.stderr, /cannot inspect the branch/);
    assert.strictEqual(r.status, 0, r.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bw-kakc AC3/AC4: a done handoff that removes a suite and a test is rejected locally with the rule and an example, and accepted with the entry', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ho-integrity-'));
  try {
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo);
    const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'breathing.test.ts'), "suite('breathing background', () => {\n  test('pulses every 4s', () => {});\n});\ntest('kept', () => {});\n");
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'bead/x');
    fs.writeFileSync(path.join(repo, 'breathing.test.ts'), "test('kept', () => {});\n");
    git('add', '.');
    git('commit', '-q', '-m', 'remove the feature');
    const store = path.join(dir, 'store.json');
    const fakeBd = path.join(dir, 'fakebd.js');
    fs.writeFileSync(fakeBd, `
const fs = require('fs'); const f = ${JSON.stringify(store)}; const a = process.argv.slice(2);
const st = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { metadata: {} };
if (a[0] === 'show') { console.log(JSON.stringify([{ acceptance_criteria: 'one', labels: [], metadata: st.metadata }])); }
else { for (let i = 0; i < a.length; i++) if (a[i] === '--set-metadata') { const [k, ...v] = a[i + 1].split('='); st.metadata[k] = v.join('='); } fs.writeFileSync(f, JSON.stringify(st)); }
`);
    const run = (touched) => {
      const hf = path.join(dir, 'h.json');
      fs.writeFileSync(hf, JSON.stringify({ outcome: 'done', summary: 's', handoff: 'h', tests_touched: touched, ac_evidence: [{ criterion: 1, met: true, evidence: 'e' }] }));
      return spawnSync(process.execPath, [path.join(__dirname, 'handoff.js'), 'bw-x', hf], { cwd: repo, encoding: 'utf8', env: { ...process.env, BW_HANDOFF_BD: fakeBd } });
    };
    const rejected = run([]);
    assert.strictEqual(rejected.status, 1);
    assert.match(rejected.stderr, /pulses every 4s.*removed without a tests_touched entry/);
    assert.match(rejected.stderr, /Rule: .*contain one another.*Example: \{"test":/);
    assert.ok(!fs.existsSync(store), 'nothing is written on a rejection');
    const accepted = run([{ test: 'breathing background', reason: 'replaced by a static accent' }]);
    assert.strictEqual(accepted.status, 0, accepted.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Contract 8 (bw-mnwm): a bead that needs no change hands off `no-change` with its reason: no commits, no per-criterion evidence.
const noChange = (over = {}) => ({ outcome: 'no-change', summary: 'Already fixed on main by 87384e80e.', handoff: 'Ran the repro on main: it passes.', tests_touched: [], ac_evidence: [], ...over });

test('no-change needs a reason and no criterion evidence; it refuses a decision, evidence or touched tests (bw-mnwm AC1)', () => {
  assert.deepStrictEqual(validateHandoff(noChange(), AC), []);
  assert.ok(validateHandoff(noChange({ summary: ' ' }), AC).some((e) => /summary/.test(e)));
  assert.ok(validateHandoff(noChange({ decision: DECISION }), AC).some((e) => /decision may not be present/.test(e)));
  assert.ok(validateHandoff(noChange({ ac_evidence: good().ac_evidence }), AC).some((e) => /ac_evidence must be empty/.test(e)));
  assert.ok(validateHandoff(noChange({ tests_touched: [{ test: 'a', reason: 'b' }] }), AC).some((e) => /tests_touched must be empty/.test(e)));
});

test('main takes a no-change handoff with no commits beyond main and refuses one with commits or a dirty worktree (bw-mnwm AC1)', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ho-nochange-'));
  try {
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo);
    const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'a'), '1');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'bead/x');
    const store = path.join(dir, 'store.json');
    // An earlier blocked handoff left its decision on the bead: a no-change one must not leave it to be read as its own.
    fs.writeFileSync(store, JSON.stringify({ labels: ['dispatch-running'], metadata: { decision: '{}', question: 'old?' } }));
    const fakeBd = path.join(dir, 'fakebd.js');
    fs.writeFileSync(fakeBd, `
const fs = require('fs'); const f = ${JSON.stringify(store)}; const a = process.argv.slice(2);
const st = JSON.parse(fs.readFileSync(f, 'utf8'));
if (a[0] === 'show') { console.log(JSON.stringify([{ acceptance_criteria: 'one', labels: st.labels, metadata: st.metadata }])); }
else {
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--set-metadata') { const [k, ...v] = a[i + 1].split('='); st.metadata[k] = v.join('='); }
    if (a[i] === '--unset-metadata') delete st.metadata[a[i + 1]];
    if (a[i] === '--add-label') st.labels.push(a[i + 1]);
    if (a[i] === '--remove-label') st.labels = st.labels.filter((l) => l !== a[i + 1]);
  }
  fs.writeFileSync(f, JSON.stringify(st));
}
`);
    const hf = path.join(dir, 'h.json');
    fs.writeFileSync(hf, JSON.stringify(noChange()));
    const run = () => spawnSync(process.execPath, [path.join(__dirname, 'handoff.js'), 'bw-x', hf], { cwd: repo, encoding: 'utf8', env: { ...process.env, BW_HANDOFF_BD: fakeBd } });
    const read = () => JSON.parse(fs.readFileSync(store, 'utf8'));

    fs.writeFileSync(path.join(repo, 'loose'), 'x');
    const dirty = run();
    assert.strictEqual(dirty.status, 1);
    assert.match(dirty.stderr, /no-change requires a clean worktree/);
    git('add', '.');
    git('commit', '-q', '-m', 'work');
    const committed = run();
    assert.strictEqual(committed.status, 1);
    assert.match(committed.stderr, /no-change requires a branch with no commits beyond main/);
    assert.strictEqual(read().metadata.outcome, undefined, 'nothing written on a rejection');

    git('reset', '-q', '--hard', 'main');
    const ok = run();
    assert.strictEqual(ok.status, 0, ok.stderr);
    assert.strictEqual(read().metadata.outcome, 'no-change');
    assert.strictEqual(read().metadata.summary, noChange().summary);
    assert.strictEqual(read().metadata.decision, undefined);
    assert.strictEqual(read().metadata.question, undefined);
    assert.deepStrictEqual(read().labels, ['dispatch-verifying']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// "the vsix carries every file its un-ignored kit/ and scripts/ scripts require, transitively (bw-rzjp)" moved to
// scripts/repo-rules.test.js, a unit file (bw-fmsy).
