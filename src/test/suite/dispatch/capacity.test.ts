import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CapacityQuery, CapacityStore, makeCapacityQueryOpener, probeCapacity, RawUsageResponse, toCapacityReading, usageFromTranscript } from '../../../dispatch/capacity';
import { SessionEndChain } from '../../../dispatch/sessionEndChain';
import { transcriptPath } from '../../../views/sessionOutput';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

// A real `cost-state` line (bw-hjrn.1 spike), captured from a live session's own transcript at
// `<configDir>/projects/<worktree>/<session>.jsonl`. Interleaved with other real line types (assistant,
// user, mode) the way an actual transcript is: `usageFromTranscript` must skip everything but the last
// `cost-state` line.
const ASSISTANT_LINE = '{"type":"assistant","message":{"content":[{"type":"text","text":"hi"}]}}';
const USER_LINE = '{"type":"user","message":{"content":"hi"}}';
const firstCostState =
  '{"type":"cost-state","sessionId":"s1","totalCostUSD":0.10,"modelUsage":{"claude-sonnet-5":{"inputTokens":10,"outputTokens":20,"cacheReadInputTokens":30,"cacheCreationInputTokens":40,"costUSD":0.10}}}';
const lastCostState =
  '{"type":"cost-state","sessionId":"s1","totalCostUSD":0.3059062,"totalAPIDuration":63957,"totalToolDuration":12072,"totalLinesAdded":19,"totalLinesRemoved":0,"totalDuration":1960582,"startTime":1791695911552,"modelUsage":{"claude-sonnet-5":{"inputTokens":22,"outputTokens":4184,"thinkingTokens":1739,"cacheReadInputTokens":755671,"cacheCreationInputTokens":28222,"webSearchRequests":0,"costUSD":0.3059062}},"hasUnknownModelCost":false}';

suite('usageFromTranscript (bw-hjrn.1)', () => {
  test('parses a real cost-state line into a DispatchUsage with the right totals and per-model breakdown', () => {
    const text = [ASSISTANT_LINE, USER_LINE, firstCostState, ASSISTANT_LINE, lastCostState].join('\n');
    assert.deepStrictEqual(usageFromTranscript(text), {
      total_cost_usd: 0.3059062,
      input_tokens: 22,
      output_tokens: 4184,
      cache_read_input_tokens: 755671,
      cache_creation_input_tokens: 28222,
      per_model: {
        'claude-sonnet-5': {
          input_tokens: 22,
          output_tokens: 4184,
          cache_read_input_tokens: 755671,
          cache_creation_input_tokens: 28222,
          cost_usd: 0.3059062,
        },
      },
    });
  });

  test('takes the LAST cost-state line, not the first, when several accumulate in the file', () => {
    const text = [firstCostState, lastCostState].join('\n');
    assert.strictEqual(usageFromTranscript(text)?.total_cost_usd, 0.3059062);
  });

  test('sums per-model tokens across more than one model', () => {
    const twoModels =
      '{"type":"cost-state","totalCostUSD":1,"modelUsage":{"a":{"inputTokens":1,"outputTokens":2,"cacheReadInputTokens":3,"cacheCreationInputTokens":4,"costUSD":0.4},"b":{"inputTokens":10,"outputTokens":20,"cacheReadInputTokens":30,"cacheCreationInputTokens":40,"costUSD":0.6}}}';
    const usage = usageFromTranscript(twoModels);
    assert.strictEqual(usage?.input_tokens, 11);
    assert.strictEqual(usage?.output_tokens, 22);
    assert.strictEqual(usage?.cache_read_input_tokens, 33);
    assert.strictEqual(usage?.cache_creation_input_tokens, 44);
    assert.deepStrictEqual(Object.keys(usage?.per_model ?? {}), ['a', 'b']);
  });

  test('undefined for a transcript with no cost-state line', () => {
    assert.strictEqual(usageFromTranscript([ASSISTANT_LINE, USER_LINE].join('\n')), undefined);
  });

  test('undefined for an empty transcript', () => {
    assert.strictEqual(usageFromTranscript(''), undefined);
  });

  test('a malformed line never throws and is skipped: a trailing partial line is still written past', () => {
    const text = [lastCostState, '{"type":"assistant","message":{"content":'].join('\n'); // truncated, still being written
    assert.doesNotThrow(() => usageFromTranscript(text));
    assert.strictEqual(usageFromTranscript(text)?.total_cost_usd, 0.3059062);
  });

  test('a cost-state line missing modelUsage still yields the total, with an empty breakdown', () => {
    const text = '{"type":"cost-state","totalCostUSD":0.5}';
    assert.deepStrictEqual(usageFromTranscript(text), {
      total_cost_usd: 0.5,
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      per_model: {},
    });
  });
});

// A real usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET() response (bw-hjrn.1, captured live via the
// Agent SDK during the human-directed spike), trimmed to the fields toCapacityReading reads. The real response
// carries many more fields (session cost, subscription_type, behaviors, extra_usage, limits[]...); the parser
// must read only rate_limits_available/rate_limits.five_hour/seven_day and ignore the rest.
const REAL_USAGE_RESPONSE: RawUsageResponse = {
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 4, resets_at: '2026-10-12T00:20:00.335436+00:00' },
    seven_day: { utilization: 50, resets_at: '2026-10-14T15:00:00.335454+00:00' },
  },
};

/**
 * bw-eptd.7 AC3: with no `claude -p` left, a bead's spend has one source, the interactive (TUI) session's own transcript.
 * The handoff of a live TUI session is what ends it for the dispatcher (`endSession(id, {})`, extension.ts's
 * `endHandedOffTerminals`), and that end must still record `dispatch_usage` from the transcript.
 */
suite('capacity: per-bead spend read from the TUI session\'s own transcript (bw-eptd.7 AC3)', () => {
  test('a TUI session\'s handoff records dispatch_usage from <config dir>/projects/<worktree>/<session>.jsonl', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tui-usage-'));
    const prev = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = dir;
    try {
      const worktree = 'C:/repo/.beads/worktrees/bw-u';
      const session = '11111111-2222-4333-8444-555555555555';
      const transcript = transcriptPath(dir, worktree, session);
      fs.mkdirSync(path.dirname(transcript), { recursive: true });
      fs.writeFileSync(transcript, [ASSISTANT_LINE, USER_LINE, firstCostState, lastCostState].join('\n'));
      const backend = new FakeIssueBackend();
      // Ready to merge with its verify newer than its handoff: the end records usage and verifies nothing.
      backend.seed({
        id: 'bw-u',
        title: 'u',
        status: 'in_progress',
        priority: 1,
        issueType: 'task',
        labels: ['dispatch-needs-merge'],
        dependencies: [],
        metadata: { git_worktree_path: worktree, dispatch_session: session, handoff_at: '2026-10-24T10:00:00Z', verify: JSON.stringify({ passed: true, at: '2026-10-24T10:05:00Z' }) },
      });
      const chain = new SessionEndChain({
        backend: () => backend,
        root: () => dir,
        read: () => undefined,
        verifyCommands: () => [],
        permissionFlags: () => '',
        message: async () => ({ sent: true }),
        openTerminal: () => assert.fail('no session is opened'),
        events: { record: async () => undefined },
        notify: { info: () => undefined, warning: (m) => assert.fail(m), error: (m) => assert.fail(m) },
        requestRefresh: () => undefined,
        log: () => undefined,
      });
      await chain.endSession('bw-u', {});
      const usage = JSON.parse(String((await backend.show('bw-u')).metadata?.dispatch_usage));
      assert.strictEqual(usage.total_cost_usd, 0.3059062);
      assert.strictEqual(usage.per_model['claude-sonnet-5'].output_tokens, 4184);
    } finally {
      if (prev === undefined) {
        delete process.env.CLAUDE_CONFIG_DIR;
      } else {
        process.env.CLAUDE_CONFIG_DIR = prev;
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

suite('toCapacityReading (bw-hjrn.1)', () => {
  test('a real response parses into a CapacityReading with the right utilization and reset times', () => {
    assert.deepStrictEqual(toCapacityReading(REAL_USAGE_RESPONSE, '2026-10-11T19:00:00.000Z', 'probe-1'), {
      window: { utilization: 4, resetsAt: '2026-10-12T00:20:00.335436+00:00' },
      week: { utilization: 50, resetsAt: '2026-10-14T15:00:00.335454+00:00' },
      observedAt: '2026-10-11T19:00:00.000Z',
      sessionId: 'probe-1',
    });
  });

  test('undefined when rate_limits_available is false (API key / Bedrock / Vertex sessions)', () => {
    assert.strictEqual(toCapacityReading({ rate_limits_available: false, rate_limits: null }, 'now', 'p'), undefined);
  });

  test('undefined for a missing or malformed response (a future SDK changed the shape)', () => {
    assert.strictEqual(toCapacityReading(undefined, 'now', 'p'), undefined);
    assert.strictEqual(toCapacityReading({}, 'now', 'p'), undefined);
    assert.strictEqual(toCapacityReading({ rate_limits_available: true }, 'now', 'p'), undefined);
  });

  test('one window missing or null leaves only that side undefined', () => {
    const reading = toCapacityReading({ rate_limits_available: true, rate_limits: { five_hour: null, seven_day: { utilization: 10, resets_at: 'x' } } }, 'now', 'p');
    assert.strictEqual(reading?.window, undefined);
    assert.deepStrictEqual(reading?.week, { utilization: 10, resetsAt: 'x' });
  });

  test('a window with utilization or resets_at null (not yet known) is undefined, not a reading with null fields', () => {
    const reading = toCapacityReading({ rate_limits_available: true, rate_limits: { five_hour: { utilization: null, resets_at: 'x' } } }, 'now', 'p');
    assert.strictEqual(reading?.window, undefined);
  });
});

function fakeQuery(opts: { usage?: () => Promise<unknown>; closed?: { count: number } }): CapacityQuery {
  return {
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: opts.usage ?? (async () => REAL_USAGE_RESPONSE),
    close: () => {
      if (opts.closed) {
        opts.closed.count++;
      }
    },
  };
}

suite('probeCapacity (bw-hjrn.1)', () => {
  test('a real response round-trips into a CapacityReading, and the query is always closed', async () => {
    const closed = { count: 0 };
    const reading = await probeCapacity(() => fakeQuery({ closed }), () => new Date('2026-10-11T19:00:00.000Z'));
    assert.strictEqual(typeof reading?.sessionId, 'string');
    assert.deepStrictEqual(
      { ...reading, sessionId: undefined },
      {
        window: { utilization: 4, resetsAt: '2026-10-12T00:20:00.335436+00:00' },
        week: { utilization: 50, resetsAt: '2026-10-14T15:00:00.335454+00:00' },
        observedAt: '2026-10-11T19:00:00.000Z',
        sessionId: undefined,
      },
    );
    assert.strictEqual(closed.count, 1);
  });

  test('a throwing control request resolves to undefined, never rejects, and still closes the query', async () => {
    const closed = { count: 0 };
    const reading = await probeCapacity(() => fakeQuery({ usage: async () => { throw new Error('no CLI'); }, closed }));
    assert.strictEqual(reading, undefined);
    assert.strictEqual(closed.count, 1);
  });

  test('openQuery itself throwing (e.g. the SDK is not installed) resolves to undefined, not a rejection', async () => {
    const reading = await probeCapacity(() => {
      throw new Error('cannot spawn claude');
    });
    assert.strictEqual(reading, undefined);
  });

  test('a control request that never resolves times out to undefined rather than hanging', async () => {
    const closed = { count: 0 };
    const reading = await probeCapacity(() => fakeQuery({ usage: () => new Promise(() => {}), closed }), () => new Date(), 20);
    assert.strictEqual(reading, undefined);
    assert.strictEqual(closed.count, 1);
  });

  test('an openQuery that returns undefined (the SDK could not be loaded) resolves to undefined, not a crash', async () => {
    const reading = await probeCapacity(() => undefined);
    assert.strictEqual(reading, undefined);
  });
});

// bw-jeuj: a VSIX built by `npm run package` ships no node_modules, so `@anthropic-ai/claude-agent-sdk` (a
// runtime dependency, external to the bundle) is not guaranteed to be there. `makeCapacityQueryOpener` must
// never let that module being missing or broken propagate past a `require` into a top-level crash.
suite('makeCapacityQueryOpener (bw-jeuj)', () => {
  async function* noInput(): AsyncGenerator<unknown> {
    await new Promise<never>(() => {});
  }

  test('a loadSdk that throws (module not found) yields an opener that returns undefined, never throws', () => {
    const openQuery = makeCapacityQueryOpener(noInput, '/unused', undefined, () => {
      throw new Error("Cannot find module '@anthropic-ai/claude-agent-sdk'");
    });
    assert.strictEqual(openQuery(), undefined);
  });

  test('a working loadSdk yields an opener that calls query() with the given prompt and returns its result', () => {
    const query = fakeQuery({});
    let seenPrompt: AsyncGenerator<unknown> | undefined;
    const openQuery = makeCapacityQueryOpener(noInput, '/unused', undefined, () => ({
      query: (opts) => {
        seenPrompt = opts.prompt;
        return query;
      },
    }));
    assert.strictEqual(openQuery(), query);
    assert.ok(seenPrompt, 'query() was called with a prompt');
  });
});

// bw-cmys: the probe passes the user's own installed `claude` (resolveClaudeExecutable) as
// pathToClaudeCodeExecutable, so the SDK spawns that instead of its bundled platform-native binary --
// the vendored closure no longer ships one (scripts/vendor-sdk/run.js).
suite('makeCapacityQueryOpener pathToClaudeCodeExecutable (bw-cmys)', () => {
  async function* noInput(): AsyncGenerator<unknown> {
    await new Promise<never>(() => {});
  }

  test('a given claudeExecutablePath is passed through as options.pathToClaudeCodeExecutable', () => {
    const query = fakeQuery({});
    let seenOptions: { pathToClaudeCodeExecutable?: string } | undefined;
    const openQuery = makeCapacityQueryOpener(noInput, '/unused', '/real/claude.exe', () => ({
      query: (opts) => {
        seenOptions = opts.options;
        return query;
      },
    }));
    assert.strictEqual(openQuery(), query);
    assert.deepStrictEqual(seenOptions, { pathToClaudeCodeExecutable: '/real/claude.exe' });
  });

  test('undefined claudeExecutablePath (claude not found) omits options entirely, no crash', () => {
    const query = fakeQuery({});
    let seenOptions: { pathToClaudeCodeExecutable?: string } | undefined = { pathToClaudeCodeExecutable: 'sentinel' };
    const openQuery = makeCapacityQueryOpener(noInput, '/unused', undefined, () => ({
      query: (opts) => {
        seenOptions = opts.options;
        return query;
      },
    }));
    assert.strictEqual(openQuery(), query);
    assert.strictEqual(seenOptions, undefined);
  });
});

// bw-hjrn.15: why there is no reading, for the meters to say instead of a bare "No reading".
suite('CapacityStore.unavailable (bw-hjrn.15)', () => {
  const reading = { window: undefined, week: undefined, observedAt: '2026-10-26T00:00:00.000Z', sessionId: 's' };

  test('reports the reason while there is no reading, and nothing once a reading arrives', async () => {
    let next: typeof reading | undefined;
    const store = new CapacityStore(async () => next, undefined, () => 'claude-not-found');
    await store.refresh();
    assert.strictEqual(store.unavailable(), 'claude-not-found');
    next = reading;
    await store.refresh();
    assert.strictEqual(store.unavailable(), undefined);
  });

  test('no reason given: undefined', () => {
    assert.strictEqual(new CapacityStore(async () => undefined).unavailable(), undefined);
  });
});

// bw-etns: a VSIX built by `npm run package` now vendors the SDK's own runtime dependency closure into
// `<extensionRoot>/vendor/node_modules/` (scripts/vendor-sdk/run.js) rather than relying on a developer's own
// node_modules (which an installed VSIX never has, per bw-jeuj above). The default `loadSdk` must prefer that
// vendored copy and only fall back to the bare specifier (a dev/F5 extension host's own node_modules) when
// nothing is vendored.
suite('makeCapacityQueryOpener default loadSdk (bw-etns)', () => {
  async function* noInput(): AsyncGenerator<unknown> {
    await new Promise<never>(() => {});
  }

  function writeFakeVendoredSdk(extensionRoot: string, markerQuery: () => unknown): void {
    const sdkDir = path.join(extensionRoot, 'vendor', 'node_modules', '@anthropic-ai', 'claude-agent-sdk');
    fs.mkdirSync(sdkDir, { recursive: true });
    fs.writeFileSync(path.join(sdkDir, 'package.json'), JSON.stringify({ name: '@anthropic-ai/claude-agent-sdk', main: 'index.js' }));
    fs.writeFileSync(path.join(sdkDir, 'index.js'), `module.exports = { query: () => (${markerQuery.toString()})() };`);
  }

  test('prefers the vendored copy under <extensionRoot>/vendor/node_modules when one is present', () => {
    const extensionRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-etns-vendor-'));
    try {
      writeFakeVendoredSdk(extensionRoot, () => 'from-vendor');
      const openQuery = makeCapacityQueryOpener(noInput, extensionRoot, undefined);
      assert.strictEqual(openQuery(), 'from-vendor' as unknown as CapacityQuery);
    } finally {
      fs.rmSync(extensionRoot, { recursive: true, force: true });
    }
  });

  test('falls back to the bare specifier when nothing is vendored at <extensionRoot>/vendor/node_modules', () => {
    const extensionRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-etns-vendor-'));
    try {
      // No vendor/ written here; this dev worktree's own node_modules has the real SDK installed, so the
      // fallback `require('@anthropic-ai/claude-agent-sdk')` succeeds and query() goes on to start the claude CLI.
      // bw-nxhe: this runs under the plain-node unit runner, whose process guard forbids that start (it also must not
      // really launch claude). spawn is swapped for a stub that records the attempt, so reaching it proves the SDK loaded.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const cp = require('child_process') as { spawn: (...args: unknown[]) => unknown };
      const realSpawn = cp.spawn;
      let reachedSpawn = false;
      cp.spawn = () => {
        reachedSpawn = true;
        throw new Error('stub: claude is not started in a unit test');
      };
      let opened: CapacityQuery | undefined;
      try {
        // An explicit executable (any file that exists) so the SDK goes straight to spawn instead of first looking for its
        // platform's native claude binary, which a Linux CI install does not resolve the way a Windows one does (bw-ufnv).
        opened = makeCapacityQueryOpener(noInput, extensionRoot, process.execPath)();
      } finally {
        cp.spawn = realSpawn;
      }
      // In the Linux extension host the SDK may hold its own reference to spawn, so the stub is not reached; a query
      // object coming back proves the same thing: the fallback require loaded the SDK and query() ran (bw-ufnv).
      try {
        assert.ok(reachedSpawn || opened !== undefined, 'fallback require() of the real installed SDK should load it and reach its process start');
      } finally {
        opened?.close();
      }
    } finally {
      fs.rmSync(extensionRoot, { recursive: true, force: true });
    }
  });
});

suite('toCapacityReading: extra usage and model-scoped windows (bw-stxq.1 AC2)', () => {
  const base = { five_hour: { utilization: 4, resets_at: 'a' }, seven_day: { utilization: 50, resets_at: 'b' } };

  test('extra_usage and model_scoped are carried when present', () => {
    const reading = toCapacityReading(
      {
        rate_limits_available: true,
        rate_limits: {
          ...base,
          model_scoped: [{ display_name: 'Fable', utilization: 12, resets_at: 'c' }, { display_name: 'Opus', utilization: null, resets_at: null }],
          extra_usage: { is_enabled: true, monthly_limit: 5000, used_credits: 1250, utilization: 25, currency: 'USD' },
        },
      },
      'now',
      'p',
    );
    assert.deepStrictEqual(reading?.extraUsage, { isEnabled: true, monthlyLimit: 5000, usedCredits: 1250, utilization: 25, currency: 'USD' });
    assert.deepStrictEqual(reading?.modelScoped, [
      { displayName: 'Fable', utilization: 12, resetsAt: 'c' },
      { displayName: 'Opus', utilization: undefined, resetsAt: undefined },
    ]);
  });

  test('absent: the reading is well-formed and carries neither key', () => {
    const reading = toCapacityReading({ rate_limits_available: true, rate_limits: base }, 'now', 'p');
    assert.deepStrictEqual(reading, { window: { utilization: 4, resetsAt: 'a' }, week: { utilization: 50, resetsAt: 'b' }, observedAt: 'now', sessionId: 'p' });
  });

  test('null extra_usage, null model_scoped and a malformed row leave the reading well-formed', () => {
    const reading = toCapacityReading(
      { rate_limits_available: true, rate_limits: { ...base, extra_usage: null, model_scoped: null } },
      'now',
      'p',
    );
    assert.ok(reading);
    assert.strictEqual('extraUsage' in reading, false);
    assert.strictEqual('modelScoped' in reading, false);
    const odd = toCapacityReading({ rate_limits_available: true, rate_limits: { ...base, extra_usage: {} as never, model_scoped: [{} as never] } }, 'now', 'p');
    assert.strictEqual(odd?.extraUsage, undefined);
    assert.deepStrictEqual(odd?.modelScoped, []);
  });

  test('an empty model_scoped array (the endpoint listed none) is kept as an empty list', () => {
    assert.deepStrictEqual(toCapacityReading({ rate_limits_available: true, rate_limits: { ...base, model_scoped: [] } }, 'now', 'p')?.modelScoped, []);
  });

  test('extra usage disabled with null amounts', () => {
    const reading = toCapacityReading({ rate_limits_available: true, rate_limits: { ...base, extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null } } }, 'now', 'p');
    assert.deepStrictEqual(reading?.extraUsage, { isEnabled: false, monthlyLimit: undefined, usedCredits: undefined, utilization: undefined, currency: undefined });
  });
});
