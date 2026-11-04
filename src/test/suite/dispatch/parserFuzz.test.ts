import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend } from '../../../backend/bdBackend';
import { BackendError } from '../../../backend/types';
import { usageFromTranscript } from '../../../dispatch/capacity';
import { ClaudeSessionReader, parseSessionFile } from '../../../dispatch/claudeSessions';
import { readCostTimeline } from '../../../dispatch/costTimeline';
import { parseActivity } from '../../../dispatch/sessionActivity';

/**
 * Robustness fuzzing of the parsers of formats we do not own (bw-jztx.13): Claude Code's transcript rows, its
 * `sessions/<pid>.json` files, and `bd ... --json`. The rules, for every parser:
 *   1. never throw (the adapter may only throw a BackendError);
 *   2. a bad row is skipped, and the rows around it give the result they would give alone;
 *   3. the output accounts for exactly the valid rows: the injected bad rows are counted by the test, and none of
 *      them show up as an entry.
 * Inputs are generated from a fixed seed, so a failure reproduces.
 */

// Compiled to out/test/suite/dispatch; the fixture files stay under src/.
const FIXTURES_DIR = path.resolve(__dirname, '../../../../src/test/fixtures/transcripts');
const fixture = (name: string): string => fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');

/** mulberry32: a small seeded PRNG, so every generated input is the same on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

const JUNK: readonly unknown[] = [null, 0, -1, 1e308, 'x', '', '2026-13-45T99:99:99Z', true, false, [], {}, [null], { a: null }];

/** Replaces, deletes or retypes one randomly chosen value somewhere inside a parsed row. */
function mutate(r: Rand, value: unknown): unknown {
  const root: Record<string, unknown> = { v: value };
  let holder: Record<string, unknown> | unknown[] = root;
  let key: string | number = 'v';
  for (let depth = 0; depth < 6; depth++) {
    const here: unknown = (holder as Record<string | number, unknown>)[key];
    if (here === null || typeof here !== 'object' || r() < 0.25) {
      break;
    }
    const ks: string[] = Object.keys(here);
    if (ks.length === 0) {
      break;
    }
    holder = here as Record<string, unknown>;
    key = pick<string>(r, ks);
  }
  if (r() < 0.3 && !Array.isArray(holder)) {
    delete (holder as Record<string, unknown>)[key as string];
  } else {
    (holder as Record<string | number, unknown>)[key] = pick(r, JUNK);
  }
  return root.v;
}

/** Lines every transcript reader must ignore without touching its result: unparsable, non-object, or a kind it does not know. */
function ignorableLine(r: Rand, validLines: string[]): string {
  const kind = Math.floor(r() * 5);
  if (kind === 0) {
    const l = pick(r, validLines);
    return l.slice(0, Math.floor(r() * l.length)); // truncated mid-write; may be '' (also skipped)
  }
  if (kind === 1) {
    return pick(r, ['null', '5', '"text"', '[]', '[1,{"type":"assistant"}]', 'true', '-0.5e3']);
  }
  if (kind === 2) {
    return JSON.stringify({ type: pick(r, ['summary', 'file-history-snapshot', 'attachment', 'future-row-kind', 'last-prompt']), n: r() });
  }
  if (kind === 3) {
    return pick(r, ['{}', '{"type":null}', '{"type":42}', '{"message":{"content":"x"}}']);
  }
  return pick(r, ['\u0000\u0001garbage', '{"type":"assistant"', '}{', '﻿', 'undefined', '   ']);
}

/** `lines` with `count` ignorable lines spliced in at random places. */
function withBadRows(r: Rand, lines: string[], count: number): string[] {
  const out = [...lines];
  for (let i = 0; i < count; i++) {
    out.splice(Math.floor(r() * (out.length + 1)), 0, ignorableLine(r, lines));
  }
  return out;
}

const TRANSCRIPTS = ['basic.jsonl', 'with-cost-state.jsonl', 'claude-2.1.317.jsonl'];
const validLinesOf = (name: string): string[] => fixture(name).split('\n').filter((l) => l.trim() !== '');

/** Runs `f` for many seeds; the failure message names the seed and the input so it reproduces. */
function forSeeds(n: number, f: (r: Rand, seed: number) => void): void {
  for (let seed = 1; seed <= n; seed++) {
    f(rng(seed * 7919), seed);
  }
}

function neverThrows<T>(label: string, input: string, f: () => T): T {
  try {
    return f();
  } catch (e) {
    assert.fail(`${label} threw ${(e as Error)?.constructor?.name ?? typeof e}: ${(e as Error)?.message} on input:\n${input.slice(0, 600)}`);
  }
}

suite('parser fuzz: outside formats (bw-jztx.13)', () => {
  suite('readCostTimeline', () => {
    test('bad rows around valid rows are skipped and counted, and leave the result unchanged', () => {
      for (const name of TRANSCRIPTS) {
        const valid = validLinesOf(name);
        const clean = readCostTimeline(valid.join('\n'));
        forSeeds(150, (r, seed) => {
          const bad = 1 + Math.floor(r() * 12);
          const text = withBadRows(r, valid, bad).join('\n');
          const got = neverThrows(`readCostTimeline(${name}, seed ${seed})`, text, () => readCostTimeline(text));
          assert.deepStrictEqual(got, clean, `${name} seed ${seed}: ${bad} bad rows changed the result`);
          if (got.kind === 'ok' && clean.kind === 'ok') {
            assert.strictEqual(got.entries.length, clean.entries.length, `${name} seed ${seed}: an injected bad row became an entry`);
          }
        });
      }
    });

    test('rows with missing, extra or wrongly typed fields never throw; the result is a timeline or "unreadable"', () => {
      for (const name of TRANSCRIPTS) {
        const valid = validLinesOf(name);
        forSeeds(300, (r, seed) => {
          const lines = valid.map((l) => (r() < 0.4 ? JSON.stringify(mutate(r, JSON.parse(l))) : l));
          const text = lines.join('\n');
          const got = neverThrows(`readCostTimeline(${name}, mutated, seed ${seed})`, text, () => readCostTimeline(text));
          assert.ok(got.kind === 'ok' || got.kind === 'unreadable', `${name} seed ${seed}: unexpected result kind`);
          if (got.kind === 'ok') {
            for (const e of got.entries) {
              assert.ok(Number.isFinite(e.inputTokens + e.outputTokens) || typeof e.inputTokens !== 'number', 'token counts stay numeric');
            }
          }
        });
      }
    });

    test('empty, whitespace-only, and a huge file do not throw', () => {
      for (const text of ['', '\n\n\n', '   \r\n  ']) {
        assert.strictEqual(neverThrows('readCostTimeline(blank)', text, () => readCostTimeline(text)).kind, 'ok');
      }
      const valid = validLinesOf('basic.jsonl');
      const huge = Array.from({ length: 20000 }, (_, i) => valid[i % valid.length]).join('\n');
      assert.ok(neverThrows('readCostTimeline(huge)', '(20000 lines)', () => readCostTimeline(huge)));
    });
  });

  suite('usageFromTranscript (capacity.ts)', () => {
    test('bad rows around the cost-state row are skipped and leave the result unchanged', () => {
      const valid = validLinesOf('with-cost-state.jsonl');
      const clean = usageFromTranscript(valid.join('\n'));
      assert.ok(clean !== undefined, 'the fixture has a cost-state row');
      forSeeds(150, (r, seed) => {
        const text = withBadRows(r, valid, 1 + Math.floor(r() * 12)).join('\n');
        const got = neverThrows(`usageFromTranscript(seed ${seed})`, text, () => usageFromTranscript(text));
        assert.deepStrictEqual(got, clean, `seed ${seed}`);
      });
    });

    test('a cost-state row with missing, extra or wrongly typed fields never throws', () => {
      const valid = validLinesOf('with-cost-state.jsonl');
      forSeeds(400, (r, seed) => {
        const lines = valid.map((l) => (r() < 0.6 ? JSON.stringify(mutate(r, JSON.parse(l))) : l));
        const text = lines.join('\n');
        const got = neverThrows(`usageFromTranscript(mutated, seed ${seed})`, text, () => usageFromTranscript(text));
        assert.ok(got === undefined || typeof got.total_cost_usd === 'number', `seed ${seed}: total is a number or there is no usage`);
      });
    });

    test('empty and huge inputs do not throw', () => {
      assert.strictEqual(usageFromTranscript(''), undefined);
      const valid = validLinesOf('with-cost-state.jsonl');
      const huge = Array.from({ length: 20000 }, (_, i) => valid[i % valid.length]).join('\n');
      assert.ok(neverThrows('usageFromTranscript(huge)', '(20000 lines)', () => usageFromTranscript(huge)) !== undefined);
    });
  });

  suite('parseActivity (sessionActivity.ts)', () => {
    test('bad rows around valid rows are skipped and leave the result unchanged', () => {
      for (const name of TRANSCRIPTS) {
        const valid = validLinesOf(name);
        const clean = parseActivity(valid.join('\n'));
        forSeeds(150, (r, seed) => {
          const text = withBadRows(r, valid, 1 + Math.floor(r() * 12)).join('\n');
          const got = neverThrows(`parseActivity(${name}, seed ${seed})`, text, () => parseActivity(text));
          assert.deepStrictEqual(got, clean, `${name} seed ${seed}`);
        });
      }
    });

    test('rows with missing, extra or wrongly typed fields never throw', () => {
      for (const name of TRANSCRIPTS) {
        const valid = validLinesOf(name);
        forSeeds(400, (r, seed) => {
          const text = valid.map((l) => (r() < 0.5 ? JSON.stringify(mutate(r, JSON.parse(l))) : l)).join('\n');
          const got = neverThrows(`parseActivity(${name}, mutated, seed ${seed})`, text, () => parseActivity(text));
          assert.ok((got.recentActions ?? []).every((a) => typeof a.verb === 'string' && typeof a.target === 'string'), `${name} seed ${seed}: actions are verb + target strings`);
        });
      }
    });

    test('empty and huge inputs do not throw', () => {
      assert.deepStrictEqual(parseActivity(''), {});
      const valid = validLinesOf('claude-2.1.317.jsonl');
      const huge = Array.from({ length: 20000 }, (_, i) => valid[i % valid.length]).join('\n');
      assert.ok(neverThrows('parseActivity(huge)', '(20000 lines)', () => parseActivity(huge)).lastOutputAt !== undefined);
    });
  });

  suite('Claude Code session files (claudeSessions.ts, claudeSessionFiles.ts)', () => {
    const GOOD = JSON.stringify({ pid: 4242, sessionId: 'abc', cwd: '/w', status: 'busy', startedAt: 1, extra: { a: 1 } });

    test('parseSessionFile never throws on mutated, truncated or non-object text, and a valid file is read as before', () => {
      assert.deepStrictEqual(parseSessionFile(GOOD), { pid: 4242, sessionId: 'abc', cwd: '/w', status: 'busy' });
      forSeeds(500, (r, seed) => {
        const text = r() < 0.3 ? GOOD.slice(0, Math.floor(r() * GOOD.length)) : r() < 0.3 ? pick(r, ['null', '5', '"s"', '[]', '', '{']) : JSON.stringify(mutate(r, JSON.parse(GOOD)));
        const got = neverThrows(`parseSessionFile(seed ${seed})`, text, () => parseSessionFile(text));
        assert.ok(got === undefined || (typeof got.pid === 'number' && typeof got.sessionId === 'string' && typeof got.cwd === 'string'), `seed ${seed}`);
      });
    });

    test('a directory of bad session files does not hide the good one, and a failing directory read does not throw', () => {
      const bad = ['null', '{', '[]', '{"pid":"1"}', '', 'garbage'];
      const files = [...bad.map((text, i) => ({ name: `${i}.json`, text })), { name: '4242.json', text: GOOD }, { name: 'notes.txt', text: GOOD }];
      const reader = new ClaudeSessionReader({ read: () => files, isAlive: () => true }, () => 0);
      neverThrows('ClaudeSessionReader.refresh', '(bad files)', () => reader.refresh());
      assert.deepStrictEqual(reader.sessions().map((s) => s.pid), [4242]);
      const broken = new ClaudeSessionReader({ read: () => { throw new Error('EPERM'); }, isAlive: () => true }, () => 0);
      neverThrows('ClaudeSessionReader.refresh(unreadable dir)', '(throwing read)', () => broken.refresh());
      assert.deepStrictEqual(broken.sessions(), []);
    });
  });

  suite('bd --json adapter (bdBackend.ts)', () => {
    const GOOD_ISSUE = { id: 'bw-aaaa', title: 'T', status: 'open', priority: 2, issue_type: 'task', labels: ['x'], dependencies: [], metadata: { k: 'v' } };

    function backendFor(stdout: string): { backend: BdBackend; done: () => void } {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fuzz-'));
      fs.mkdirSync(path.join(root, '.beads'));
      return { backend: new BdBackend(root, async () => ({ stdout })), done: () => fs.rmSync(root, { recursive: true, force: true }) };
    }

    /** list() resolves to issues or rejects with a BackendError; a TypeError from a bad row is a bug. */
    async function listOutcome(stdout: string): Promise<'ok' | 'backend-error'> {
      const { backend, done } = backendFor(stdout);
      try {
        await backend.list();
        return 'ok';
      } catch (e) {
        assert.ok(e instanceof BackendError, `list() threw ${(e as Error)?.constructor?.name}: ${(e as Error)?.message} on stdout:\n${stdout.slice(0, 400)}`);
        return 'backend-error';
      } finally {
        done();
      }
    }

    test('truncated output, non-array JSON and junk rows never throw anything but a BackendError', async () => {
      const full = JSON.stringify([GOOD_ISSUE, { ...GOOD_ISSUE, id: 'bw-bbbb' }]);
      const fixed = ['', 'null', '5', '"s"', '{}', '[null]', '[5]', '["x"]', '[[]]', '[{}]', '[{"id":null}]', '{"error":"boom"}', '﻿[]', 'warning: stale\n[]'];
      for (const s of fixed) {
        await listOutcome(s);
      }
      const r = rng(31337);
      for (let i = 0; i < 200; i++) {
        await listOutcome(r() < 0.5 ? full.slice(0, Math.floor(r() * full.length)) : JSON.stringify([mutate(r, GOOD_ISSUE), mutate(r, GOOD_ISSUE)]));
      }
    });

    test('a valid list is read, empty and huge outputs included', async () => {
      assert.strictEqual(await listOutcome(JSON.stringify([GOOD_ISSUE])), 'ok');
      assert.strictEqual(await listOutcome('[]'), 'ok');
      assert.strictEqual(await listOutcome(JSON.stringify(Array.from({ length: 20000 }, (_, i) => ({ ...GOOD_ISSUE, id: `bw-${i}` })))), 'ok');
    });
  });
});
