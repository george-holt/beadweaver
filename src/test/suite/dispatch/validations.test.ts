import * as assert from 'assert';
import { IntervalRun, IntervalState } from '../../../dispatch/intervalChecks';
import { resolveSettings } from '../../../settings/settingsLayers';
import {
  agentRequestable,
  checkValidation,
  whereItRuns,
  cronDue,
  EVENT_MERGED,
  EVENT_MERGE_GATE,
  gateCommandsOf,
  inQuietWindow,
  mergedTiersOf,
  parseValidation,
  resolveValidations,
  Validation,
  Validations,
} from '../../../dispatch/validations';
import { defaultProjectSettings, validationsOf } from '../../../settings/projectSettings';

// bw-djaj: validations as one declared table; the three older keys are aliases into it.

const at = (h: number, m: number, day = 31) => new Date(2026, 9, day, h, m, 0).getTime();
const MIN = 60_000;

suite('validations: the table and its aliases (bw-djaj)', () => {
  test('the three legacy keys yield the same table as the equivalent explicit one', () => {
    const legacy = {
      ...defaultProjectSettings(),
      gateCommands: ['npm run compile', 'npm run test:unit'],
      intervalCommands: ['npm run test:scripts'],
      intervalMinutes: 45,
      shadowTiers: [{ tier: 'e2e', command: 'npm run test:e2e', paths: ['src/', '!src/test/'] }],
    };
    const explicit: Validation[] = [
      { name: 'gate', commands: ['npm run compile', 'npm run test:unit'], trigger: 'event', on: EVENT_MERGE_GATE },
      { name: 'interval', commands: ['npm run test:scripts'], trigger: 'cooldown', interval: '45m' },
      { name: 'e2e', commands: ['npm run test:e2e'], trigger: 'event', on: EVENT_MERGED, paths: ['src/', '!src/test/'] },
    ];
    assert.deepStrictEqual(validationsOf(legacy), explicit);
    assert.deepStrictEqual(validationsOf({ ...defaultProjectSettings(), validations: explicit }), explicit);
  });

  test('an empty file yields no validations beyond the gate: gate-only behaviour', () => {
    const s = defaultProjectSettings();
    assert.deepStrictEqual(validationsOf(s), []);
    assert.deepStrictEqual(gateCommandsOf(validationsOf({ ...s, gateCommands: ['npm test'] })), ['npm test']);
  });

  test('an explicit entry replaces the alias of the same name; the others stay', () => {
    const s = { ...defaultProjectSettings(), intervalCommands: ['a'], gateCommands: ['g'], validations: [{ name: 'interval', commands: ['b'], trigger: 'manual' as const }] };
    assert.deepStrictEqual(resolveValidations(s).map((v) => [v.name, v.trigger, v.commands]), [['gate', 'event', ['g']], ['interval', 'manual', ['b']]]);
  });

  test('merged-event validations are the shadow tiers', () => {
    const t = mergedTiersOf([{ name: 'e2e', commands: ['x'], trigger: 'event', on: EVENT_MERGED, paths: ['src/'] }]);
    assert.deepStrictEqual(t, [{ tier: 'e2e', command: 'x', paths: ['src/'] }]);
  });

  test('parseValidation keeps a well-formed entry of each trigger and drops the rest', () => {
    assert.ok(parseValidation({ name: 'a', commands: ['c'], trigger: 'cooldown', interval: '2h' }));
    assert.ok(parseValidation({ name: 'a', commands: ['c'], trigger: 'cron', schedule: '0 3 * * *' }));
    assert.ok(parseValidation({ name: 'a', commands: ['c'], trigger: 'condition', check: 'true' }));
    assert.ok(parseValidation({ name: 'a', commands: ['c'], trigger: 'event', on: EVENT_MERGED }));
    assert.ok(parseValidation({ name: 'a', commands: ['c'], trigger: 'manual' }));
    assert.strictEqual(parseValidation({ name: 'a', commands: ['c'], trigger: 'cron', schedule: 'nope' }), undefined);
    assert.strictEqual(parseValidation({ name: 'a', commands: ['c'], trigger: 'cooldown', interval: 'soon' }), undefined);
    assert.strictEqual(parseValidation({ name: 'a', commands: [], trigger: 'manual' }), undefined);
    assert.strictEqual(parseValidation({ name: 'a', commands: ['c'], trigger: 'event', on: 'bead.closed' }), undefined);
  });
});

suite('validations: cron and quiet windows (bw-djaj)', () => {
  test('a matched minute fires', () => {
    assert.strictEqual(cronDue('0 3 * * *', at(2, 0), at(3, 0)), true);
    assert.strictEqual(cronDue('0 3 * * *', at(3, 0), at(3, 0)), false, 'not twice for one minute');
    assert.strictEqual(cronDue('0 3 * * *', at(3, 0), at(3, 0) + 30 * MIN), false);
  });

  test('a missed occurrence is caught up once, however many were missed', () => {
    assert.strictEqual(cronDue('0 3 * * *', at(3, 0, 28), at(9, 0, 31)), true, 'three nights missed: due');
    assert.strictEqual(cronDue('0 * * * *', at(1, 0), at(5, 30)), true);
  });

  test('never backfilled for a validation that has never run', () => {
    assert.strictEqual(cronDue('0 3 * * *', undefined, at(9, 0)), false);
    assert.strictEqual(cronDue('0 3 * * *', undefined, at(3, 0)), true, 'the current minute still fires');
  });

  test('steps, lists, ranges and day-of-week', () => {
    assert.strictEqual(cronDue('*/15 * * * *', undefined, at(4, 45)), true);
    assert.strictEqual(cronDue('*/15 * * * *', undefined, at(4, 40)), false);
    assert.strictEqual(cronDue('30 1-3 * * *', undefined, at(2, 30)), true);
    assert.strictEqual(cronDue('0 3 * * 6', undefined, at(3, 0, 31)), true, '2026-10-31 is a Saturday');
    assert.strictEqual(cronDue('0 3 * * 1', undefined, at(3, 0, 31)), false);
  });

  test('quiet windows, including one that wraps midnight', () => {
    assert.strictEqual(inQuietWindow(['22:00-06:00'], at(23, 0)), true);
    assert.strictEqual(inQuietWindow(['22:00-06:00'], at(5, 59)), true);
    assert.strictEqual(inQuietWindow(['22:00-06:00'], at(6, 0)), false);
    assert.strictEqual(inQuietWindow(['09:00-17:00'], at(12, 0)), true);
    assert.strictEqual(inQuietWindow([], at(12, 0)), false);
  });
});

function harness(table: Validation[], opts: { quiet?: string[]; checkExit?: number; runs?: IntervalRun[]; clock?: number } = {}) {
  let clock = opts.clock ?? at(0, 0);
  const states = new Map<string, IntervalState>();
  const runs = [...(opts.runs ?? [])];
  const ran: { sha: string; name: string; source: string; commands: string[] }[] = [];
  const filed: { titles: readonly string[]; sha: string; since: string | undefined; name: string }[] = [];
  const v = new Validations({
    table: () => table,
    quietWindows: () => opts.quiet ?? [],
    mainTip: async () => 'tip1',
    run: async (sha, val, source) => {
      ran.push({ sha, name: val.name, source, commands: val.commands });
      return runs.shift() ?? { failingTests: [], failedCommands: [] };
    },
    file: async (titles, sha, since, val) => void filed.push({ titles, sha, since, name: val.name }),
    check: async () => opts.checkExit ?? 0,
    state: (name) => ({ get: async () => ({ ...states.get(name) }), set: async (s) => void states.set(name, { ...s }) }),
    now: () => clock,
  });
  return { v, ran, filed, states, set: (t: number) => void (clock = t) };
}

const CRON: Validation = { name: 'nightly', commands: ['npm run test:kit'], trigger: 'cron', schedule: '0 3 * * *' };

suite('validations: the runner (bw-djaj)', () => {
  test('a cron validation fires once for a matched minute', async () => {
    const h = harness([CRON], { clock: at(3, 0) });
    const first = await h.v.tick();
    assert.strictEqual(first[0].kind, 'green');
    h.set(at(3, 1));
    assert.strictEqual((await h.v.tick())[0].kind, 'not-due');
    assert.strictEqual(h.ran.length, 1);
    assert.strictEqual(h.ran[0].source, 'cron');
  });

  test('a cron validation never backfills when it has never run, and catches up one missed occurrence', async () => {
    const h = harness([CRON], { clock: at(9, 0) });
    assert.strictEqual((await h.v.tick())[0].kind, 'not-due');
    h.set(at(3, 0, 30));
    await h.v.tick();
    h.set(at(9, 0, 31));
    assert.strictEqual((await h.v.tick())[0].kind, 'green', 'missed 31 Oct 03:00: caught up');
    h.set(at(9, 1, 31));
    assert.strictEqual((await h.v.tick())[0].kind, 'not-due', 'once');
    assert.strictEqual(h.ran.length, 2);
  });

  test('a cron validation never starts inside a quiet window, and is caught up when it ends', async () => {
    const h = harness([CRON], { clock: at(3, 0), quiet: ['01:00-05:00'] });
    assert.strictEqual((await h.v.tick())[0].kind, 'skipped');
    assert.strictEqual(h.ran.length, 0);
    h.set(at(5, 0));
    assert.strictEqual((await h.v.tick())[0].kind, 'not-due', 'never run: the missed minute is not backfilled');
    // a validation that has run before does catch up once the window ends
    const quiet = harness([CRON], { clock: at(3, 0, 30), quiet: ['01:00-05:00'] });
    quiet.states.set('nightly', { lastCheckAt: at(3, 0, 29) });
    assert.strictEqual((await quiet.v.tick())[0].kind, 'skipped');
    quiet.set(at(5, 0, 30));
    assert.strictEqual((await quiet.v.tick())[0].kind, 'green');
  });

  test('a manual validation fires only through the verb, on main\'s tip, with source manual', async () => {
    const man: Validation = { name: 'package-activation', commands: ['npm run check:package-activation'], trigger: 'manual' };
    const h = harness([man], { clock: at(3, 0) });
    assert.deepStrictEqual(await h.v.tick(), [], 'no tick runs it');
    assert.strictEqual(h.ran.length, 0);
    const r = await h.v.runManual('package-activation');
    assert.strictEqual(r.kind, 'green');
    assert.deepStrictEqual(h.ran, [{ sha: 'tip1', name: 'package-activation', source: 'manual', commands: man.commands }]);
    assert.strictEqual((await h.v.runManual('nope')).kind, 'unknown');
    assert.strictEqual((await harness([CRON]).v.runManual('nightly')).kind, 'not-manual');
  });

  test('a red manual run files once per failing test, with the range since the last green run', async () => {
    const man: Validation = { name: 'm', commands: ['c'], trigger: 'manual' };
    const h = harness([man], { runs: [{ failingTests: ['a', 'b', 'a'], failedCommands: [] }] });
    h.states.set('m', { lastGreenSha: 'old' });
    const r = await h.v.runManual('m');
    assert.deepStrictEqual(r, { name: 'm', kind: 'red', sha: 'tip1', titles: ['a', 'b'] });
    assert.deepStrictEqual(h.filed, [{ titles: ['a', 'b'], sha: 'tip1', since: 'old', name: 'm' }]);
  });

  test('a cooldown validation runs as an interval check: once per moved main, per interval', async () => {
    const cool: Validation = { name: 'interval', commands: ['c'], trigger: 'cooldown', interval: '30m' };
    const h = harness([cool]);
    assert.strictEqual((await h.v.tick())[0].kind, 'green');
    h.set(at(0, 0) + 31 * MIN);
    assert.strictEqual((await h.v.tick())[0].kind, 'unchanged');
    assert.strictEqual(h.ran[0].source, 'interval');
  });

  test('a condition validation runs when its check exits 0, once per tip', async () => {
    const cond: Validation = { name: 'c', commands: ['x'], trigger: 'condition', check: 'true' };
    const h = harness([cond]);
    assert.strictEqual((await h.v.tick())[0].kind, 'green');
    assert.strictEqual((await h.v.tick())[0].kind, 'unchanged');
    const no = harness([cond], { checkExit: 1 });
    assert.strictEqual((await no.v.tick())[0].kind, 'not-due');
    assert.strictEqual(no.ran.length, 0);
  });
});

// bw-tfwx.1: the validations table says where each runs and which an agent may ask for.

suite('validation pool: where it runs', () => {
  test('an entry can run on GitHub CI, naming the workflow and optionally one job', () => {
    const whole = parseValidation({ name: 'ci', runsOn: 'githubCi', workflow: 'ci.yml' });
    assert.deepStrictEqual(whole, { name: 'ci', commands: [], trigger: 'manual', runsOn: 'githubCi', workflow: 'ci.yml' });
    const one = parseValidation({ name: 'unit', runsOn: 'githubCi', workflow: 'ci.yml', job: 'unit' });
    assert.strictEqual(one?.job, 'unit');
    assert.strictEqual(whereItRuns(one as Validation), 'GitHub CI: ci.yml, job unit');
    assert.strictEqual(whereItRuns(whole as Validation), 'GitHub CI: ci.yml');
  });

  test('a GitHub CI entry can be required at the merge gate (event on bead.merge-gate), bw-tfwx.12', () => {
    const required = parseValidation({ name: 'ci', runsOn: 'githubCi', workflow: 'ci.yml', trigger: 'event', on: 'bead.merge-gate' });
    assert.deepStrictEqual(required, { name: 'ci', commands: [], trigger: 'event', on: 'bead.merge-gate', runsOn: 'githubCi', workflow: 'ci.yml' });
    assert.deepStrictEqual(gateCommandsOf([required as Validation]), [], 'the queue never runs it');
    assert.strictEqual(parseValidation({ name: 'ci', runsOn: 'githubCi', workflow: 'ci.yml', trigger: 'manual', on: 'bead.merge-gate' })?.on, undefined, 'only an event carries `on`');
  });

  test('an entry with no runsOn, or "local", runs on this computer and still needs commands', () => {
    const v = parseValidation({ name: 'a', commands: ['npm test'], trigger: 'manual' });
    assert.strictEqual(v?.runsOn, undefined);
    assert.strictEqual(whereItRuns(v as Validation), 'this computer');
    assert.strictEqual(parseValidation({ name: 'a', runsOn: 'local', commands: ['x'], trigger: 'manual' })?.runsOn, undefined);
    assert.strictEqual(parseValidation({ name: 'a', runsOn: 'local', trigger: 'manual' }), undefined);
  });
});

suite('validation pool: agent may request', () => {
  const table: Validation[] = [
    { name: 'unit', commands: ['npm test'], trigger: 'manual', agentMayRequest: true },
    { name: 'e2e', commands: ['npm run e2e'], trigger: 'manual' },
  ];

  test('only an entry the project marks can be asked for by an agent', () => {
    assert.strictEqual(agentRequestable(table, 'unit')?.name, 'unit');
    assert.strictEqual(agentRequestable(table, 'e2e'), undefined);
    assert.strictEqual(agentRequestable(table, 'nope'), undefined);
  });

  test('the mark is read from the file as agentMayRequest: true, and nothing else counts', () => {
    assert.strictEqual(parseValidation({ name: 'a', commands: ['x'], trigger: 'manual', agentMayRequest: true })?.agentMayRequest, true);
    assert.strictEqual(parseValidation({ name: 'a', commands: ['x'], trigger: 'manual', agentMayRequest: false })?.agentMayRequest, undefined);
  });
});

suite('validation pool: githubCi alias', () => {
  test('the GitHub CI switch is listed as one validation that runs on GitHub CI', () => {
    const table = validationsOf({ ...defaultProjectSettings(), githubCi: true });
    assert.deepStrictEqual(table, [{ name: 'githubCi', commands: [], trigger: 'manual', runsOn: 'githubCi' }]);
    assert.strictEqual(whereItRuns(table[0]), 'GitHub CI: any workflow');
  });

  test('a project without the switch lists nothing for it, and the gate commands are unchanged', () => {
    const s = { ...defaultProjectSettings(), gateCommands: ['npm test'] };
    assert.deepStrictEqual(validationsOf(s).map((v) => v.name), ['gate']);
    assert.deepStrictEqual(gateCommandsOf(validationsOf({ ...s, githubCi: true })), ['npm test']);
  });

  test('an explicit entry named githubCi replaces the alias', () => {
    const s = { ...defaultProjectSettings(), githubCi: true as const, validations: [{ name: 'githubCi', commands: [], trigger: 'manual' as const, runsOn: 'githubCi' as const, workflow: 'ci.yml' }] };
    assert.deepStrictEqual(validationsOf(s).map((v) => v.workflow), ['ci.yml']);
  });

  test('a GitHub CI entry is not run on this computer by Run Validation', async () => {
    const v = new Validations({
      table: () => validationsOf({ ...defaultProjectSettings(), githubCi: true }),
      quietWindows: () => [],
      mainTip: async () => 'sha',
      run: async () => {
        throw new Error('must not run');
      },
      file: async () => undefined,
      check: async () => 0,
      state: () => ({ get: async () => ({}), set: async () => undefined }),
      now: () => 0,
    });
    assert.deepStrictEqual(await v.runManual('githubCi'), { name: 'githubCi', kind: 'not-manual' });
  });
});

suite('validation pool: malformed', () => {
  test('each malformed entry gets a reason', () => {
    const reason = (raw: unknown): string => {
      const r = checkValidation(raw);
      return r.ok ? 'ok' : r.reason;
    };
    assert.match(reason('x'), /not an object/);
    assert.match(reason({ commands: ['x'], trigger: 'manual' }), /name/);
    assert.match(reason({ name: 'a', trigger: 'manual' }), /commands/);
    assert.match(reason({ name: 'a', commands: ['x'], trigger: 'weekly' }), /trigger/);
    assert.match(reason({ name: 'a', runsOn: 'githubCi' }), /workflow/);
    assert.match(reason({ name: 'a', runsOn: 'mars', commands: ['x'], trigger: 'manual' }), /runsOn/);
    assert.match(reason({ name: 'a', commands: ['x'], trigger: 'manual', agentMayRequest: 'yes' }), /agentMayRequest/);
    assert.match(reason({ name: 'a', commands: ['x'], trigger: 'cooldown', interval: 'soon' }), /interval/);
    assert.strictEqual(parseValidation({ name: 'a', runsOn: 'mars', commands: ['x'], trigger: 'manual' }), undefined);
  });

  test('the settings listing shows the ignored entry and why, and keeps the good ones', () => {
    const report = resolveSettings({ local: { validations: [{ name: 'ok', commands: ['x'], trigger: 'manual' }, { name: 'bad', runsOn: 'githubCi' }, 7] } });
    assert.deepStrictEqual(report.settings.validations.map((v) => v.name), ['ok']);
    assert.ok(report.warnings.some((w) => /^local settings: validations\[1\] "bad" ignored \(.*workflow.*\)$/.test(w)), report.warnings.join('\n'));
    assert.ok(report.warnings.some((w) => /validations\[2\] ignored \(.*not an object.*\)/.test(w)), report.warnings.join('\n'));
  });
});
