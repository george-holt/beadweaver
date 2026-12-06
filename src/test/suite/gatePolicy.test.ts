import * as assert from 'assert';
import { DEFAULT_GATES, GATE_NAMES, GateLayers, resolveGatePolicy } from '../../gates/policy';

const HUMAN = { by: 'george', at: '2026-11-03T10:00:00Z' };

suite('gate policy: precedence', () => {
  test('no layers reproduces today: human before Plan and Merge, automatic checks at Launch and After merge', () => {
    const p = resolveGatePolicy({});
    assert.deepStrictEqual(GATE_NAMES.map((g) => p[g].mode), ['human-before', 'automatic', 'human-before', 'automatic', 'human-before']);
    for (const g of GATE_NAMES) {
      assert.deepStrictEqual(p[g].entries.map((e) => ({ type: e.type, mode: e.mode })), DEFAULT_GATES[g].map((e) => ({ type: e.type, mode: e.mode })));
      assert.ok(p[g].entries.every((e) => e.layer === 'default' && !e.locked && !e.loosened));
    }
  });

  test('bead > local > repo > global > default, each result naming its layer', () => {
    const entry = (mode: 'human-before' | 'human-after' | 'sampled' | 'automatic') => ({ entries: [{ type: 'human' as const, mode, ...(mode === 'sampled' ? { sample: 3 } : {}) }] });
    const layers: GateLayers = {
      global: { merge: entry('human-after') },
      repo: { merge: entry('sampled'), launch: entry('human-before') },
      local: { merge: entry('human-before'), plan: entry('human-after') },
      bead: { merge: { ...entry('human-before'), ...HUMAN } },
    };
    const p = resolveGatePolicy(layers);
    assert.strictEqual(p.merge.entries[0].layer, 'bead');
    assert.strictEqual(p.launch.entries[0].layer, 'repo');
    assert.strictEqual(p.plan.entries[0].layer, 'local');
    assert.strictEqual(p.afterMerge.entries[0].layer, 'default');

    delete layers.bead;
    assert.strictEqual(resolveGatePolicy(layers).merge.entries[0].layer, 'local');
    delete layers.local;
    assert.strictEqual(resolveGatePolicy(layers).merge.entries[0].layer, 'repo');
    delete layers.repo;
    const g = resolveGatePolicy(layers).merge;
    assert.deepStrictEqual([g.entries[0].layer, g.entries[0].mode], ['global', 'human-after']);
  });

  test('a local value looser than the value beneath it is flagged loosened; repo and global are not', () => {
    const p = resolveGatePolicy({
      repo: { merge: { entries: [{ type: 'human', mode: 'human-before' }] } },
      local: { merge: { entries: [{ type: 'human', mode: 'automatic' }] } },
    });
    assert.deepStrictEqual([p.merge.entries[0].layer, p.merge.entries[0].loosened], ['local', true]);
    const q = resolveGatePolicy({ global: { merge: { entries: [{ type: 'human', mode: 'automatic' }] } } });
    assert.strictEqual(q.merge.entries[0].loosened, false);
  });

  test('a malformed entry is ignored with a reason and does not break the gate', () => {
    const bad = { type: 'human', mode: 'sampled' } as never;
    const p = resolveGatePolicy({ repo: { merge: { entries: [bad] } } });
    assert.strictEqual(p.merge.entries[0].layer, 'default');
    assert.match(p.merge.ignored[0].reason, /sample/);
  });
});

suite('gate policy: lock', () => {
  const lockedRepo: GateLayers['repo'] = { merge: { lock: { minimum: 'human-before' } } };

  test('a repo lock holds against a looser local and bead value, each ignored with a reason', () => {
    const p = resolveGatePolicy({
      repo: lockedRepo,
      local: { merge: { entries: [{ type: 'human', mode: 'automatic' }] } },
      bead: { merge: { entries: [{ type: 'human', mode: 'sampled', sample: 2 }], ...HUMAN } },
    });
    assert.strictEqual(p.merge.mode, 'human-before');
    assert.ok(p.merge.entries.every((e) => e.layer === 'default' && e.locked));
    assert.deepStrictEqual(p.merge.ignored.map((i) => i.layer).sort(), ['bead', 'local']);
    assert.ok(p.merge.ignored.every((i) => /lock/.test(i.reason)));
    assert.strictEqual(p.merge.lock, 'human-before');
  });

  test('a lower value at or above the floor wins', () => {
    const p = resolveGatePolicy({
      repo: { merge: { lock: { minimum: 'human-after' } } },
      local: { merge: { entries: [{ type: 'human', mode: 'human-before' }] } },
    });
    assert.deepStrictEqual([p.merge.entries[0].layer, p.merge.mode, p.merge.ignored.length], ['local', 'human-before', 0]);
  });

  test('a lock stricter than today raises the default to the floor; other gates are untouched', () => {
    const p = resolveGatePolicy({ repo: { launch: { lock: { minimum: 'human-before' } } } });
    assert.strictEqual(p.launch.mode, 'human-before');
    assert.strictEqual(p.merge.lock, undefined);
  });

  test('a lock outside the repo layer is ignored with a reason', () => {
    const p = resolveGatePolicy({ local: { merge: { lock: { minimum: 'automatic' } } } });
    assert.strictEqual(p.merge.lock, undefined);
    assert.match(p.merge.ignored[0].reason, /project layer/);
  });
});

suite('gate policy: rules', () => {
  const repo = (entries: never[]): GateLayers => ({ repo: { merge: { entries } } });

  test('conditions on type, label, hasReview and area match', () => {
    const rule = (when: object) => resolveGatePolicy(repo([{ type: 'human', mode: 'automatic', when }] as never[]), {});
    const withFacts = (when: object, facts: object) => resolveGatePolicy(repo([{ type: 'human', mode: 'automatic', when }] as never[]), facts).merge.entries[0].layer;
    assert.strictEqual(rule({}).merge.entries[0].layer, 'repo');
    assert.strictEqual(withFacts({ type: 'bug' }, { type: 'bug' }), 'repo');
    assert.strictEqual(withFacts({ type: ['bug', 'task'] }, { type: 'task' }), 'repo');
    assert.strictEqual(withFacts({ type: 'bug' }, { type: 'feature' }), 'default');
    assert.strictEqual(withFacts({ labels: ['docs'] }, { labels: ['x', 'docs'] }), 'repo');
    assert.strictEqual(withFacts({ labels: ['docs'] }, { labels: ['x'] }), 'default');
    assert.strictEqual(withFacts({ hasReview: true }, { hasReview: true }), 'repo');
    assert.strictEqual(withFacts({ hasReview: false }, {}), 'repo');
    assert.strictEqual(withFacts({ hasReview: true }, {}), 'default');
    assert.strictEqual(withFacts({ areas: ['kit'] }, { areas: ['kit', 'docs'] }), 'repo');
    assert.strictEqual(withFacts({ areas: ['kit'] }, { areas: ['docs'] }), 'default');
    assert.strictEqual(withFacts({ type: 'bug', labels: ['docs'] }, { type: 'bug' }), 'default', 'all given conditions must hold');
  });

  test('among matching rules for the same validation the strictest mode wins', () => {
    const p = resolveGatePolicy(
      repo([
        { type: 'human', mode: 'automatic' },
        { type: 'human', mode: 'human-after', when: { labels: ['docs'] } },
        { type: 'human', mode: 'sampled', sample: 4, when: { type: 'bug' } },
      ] as never[]),
      { type: 'bug', labels: ['docs'] },
    );
    assert.strictEqual(p.merge.entries.length, 1);
    assert.strictEqual(p.merge.entries[0].mode, 'human-after');
    const only = resolveGatePolicy(
      repo([{ type: 'human', mode: 'automatic' }, { type: 'human', mode: 'human-after', when: { labels: ['docs'] } }] as never[]),
      { labels: ['other'] },
    );
    assert.strictEqual(only.merge.entries[0].mode, 'automatic');
  });

  test('different validations all apply, and the gate mode is the strictest of them', () => {
    const p = resolveGatePolicy(repo([
      { type: 'human', mode: 'human-after' },
      { type: 'check', check: 'unit', mode: 'automatic' },
      { type: 'check', check: 'lint', mode: 'automatic' },
    ] as never[]));
    assert.strictEqual(p.merge.entries.length, 3);
    assert.strictEqual(p.merge.mode, 'human-after');
  });

  test('a layer with no entry matching the bead falls through to the layer beneath', () => {
    const p = resolveGatePolicy({
      global: { merge: { entries: [{ type: 'human', mode: 'human-after' }] } },
      repo: { merge: { entries: [{ type: 'human', mode: 'automatic', when: { labels: ['docs'] } }] } },
    }, { labels: ['code'] });
    assert.deepStrictEqual([p.merge.entries[0].layer, p.merge.mode], ['global', 'human-after']);
  });
});

suite('gate policy: bead loosening', () => {
  test('a bead-layer loosening without a by/at record is ignored with a reason', () => {
    const p = resolveGatePolicy({ bead: { merge: { entries: [{ type: 'human', mode: 'automatic' }] } } });
    assert.strictEqual(p.merge.mode, 'human-before');
    assert.strictEqual(p.merge.entries[0].layer, 'default');
    assert.deepStrictEqual(p.merge.ignored.map((i) => i.layer), ['bead']);
    assert.match(p.merge.ignored[0].reason, /by\/at/);
  });

  test('an incomplete record (no by, or an unparseable at) does not count', () => {
    for (const rec of [{ at: HUMAN.at }, { by: HUMAN.by }, { by: ' ', at: HUMAN.at }, { by: HUMAN.by, at: 'yesterday-ish' }]) {
      const p = resolveGatePolicy({ bead: { merge: { entries: [{ type: 'human', mode: 'automatic' }], ...rec } } });
      assert.strictEqual(p.merge.entries[0].layer, 'default', JSON.stringify(rec));
    }
  });

  test('a bead-layer loosening with a human record counts and is flagged loosened', () => {
    const p = resolveGatePolicy({ bead: { merge: { entries: [{ type: 'human', mode: 'automatic' }], ...HUMAN } } });
    assert.deepStrictEqual([p.merge.entries[0].layer, p.merge.mode, p.merge.entries[0].loosened], ['bead', 'automatic', true]);
    assert.strictEqual(p.merge.ignored.length, 0);
  });

  test('a tightening needs no record', () => {
    const p = resolveGatePolicy({ bead: { launch: { entries: [{ type: 'check', mode: 'human-before' }] } } });
    assert.deepStrictEqual([p.launch.entries[0].layer, p.launch.mode, p.launch.entries[0].loosened], ['bead', 'human-before', false]);
    assert.strictEqual(p.launch.ignored.length, 0);
  });

  test('dropping a validation that is stricter beneath is a loosening', () => {
    const layers: GateLayers = {
      repo: { merge: { entries: [{ type: 'human', mode: 'human-before' }, { type: 'ai-review', mode: 'automatic' }] } },
      bead: { merge: { entries: [{ type: 'human', mode: 'human-before' }] } },
    };
    assert.strictEqual(resolveGatePolicy(layers).merge.entries.length, 2);
    layers.bead!.merge = { ...layers.bead!.merge, ...HUMAN };
    assert.deepStrictEqual(resolveGatePolicy(layers).merge.entries.map((e) => e.type), ['human']);
  });

  test('a local loosening needs no record: the person owns their own file', () => {
    const p = resolveGatePolicy({ local: { merge: { entries: [{ type: 'human', mode: 'automatic' }] } } });
    assert.deepStrictEqual([p.merge.entries[0].layer, p.merge.entries[0].loosened], ['local', true]);
  });
});
