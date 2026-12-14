import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import { bdAvailable } from '../fakes/realBd';
import * as os from 'os';
import * as path from 'path';
import { applyUsageMetricsChoice, readUsageMetrics, realMetricsRunner } from '../../backend/usageMetrics';
import { renderSetup, USAGE_METRICS_STATEMENT } from '../../views/setupHtml';

/**
 * bw-egej.2: the setup page says that bd and Dolt send usage figures to their makers and offers one switch that turns both off.
 * Everything runs against the real bd and dolt with HOME, USERPROFILE, XDG_CONFIG_HOME and APPDATA pointed at a scratch folder,
 * so neither tool's real global config is read or written (docs/testing.md); the status is read back through `bd metrics` and
 * `dolt config --global --get`, and the config files are checked to sit under the scratch home.
 */
suite('usage figures switch on the setup page (bw-egej.2)', function () {
  this.timeout(120000);
  let home: string;
  let run: ReturnType<typeof realMetricsRunner>;

  setup(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-metrics-'));
    // DO_NOT_TRACK pinned to '' (bd reads '' as ON): this process's own value must not decide what the test reads (bw-ttnk).
    run = realMetricsRunner({ DO_NOT_TRACK: '', HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), APPDATA: path.join(home, 'AppData') });
  });
  // bd's event flusher can hold eventkit.lock for a moment after the command returns; the sealed run temp is removed with the run.
  teardown(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }));

  const page = (): string =>
    renderSetup({ repoName: 'r', beadsTracked: false, preselected: 'stealthOn', storeLocation: 'checkout', targetBranch: '', landing: '', branches: [], needs: { idPrefix: { value: 'r' } } }, 'n');

  test('the page states it and carries one switch, off until the user ticks it', () => {
    const html = page();
    assert.ok(html.includes(USAGE_METRICS_STATEMENT.replace("'", '&#39;')) || html.includes(USAGE_METRICS_STATEMENT), 'the statement is on the page');
    assert.match(USAGE_METRICS_STATEMENT, /bd and Dolt/);
    assert.match(USAGE_METRICS_STATEMENT, /usage figures to their makers/);
    assert.strictEqual((html.match(/id="metrics-off"/g) ?? []).length, 1, 'one switch');
    assert.doesNotMatch(html, /id="metrics-off"[^>]*checked/);
    assert.match(html, /if \(metricsBase !== undefined && metricsBox\.checked !== metricsBase\)/, 'Save sends the switch only when the user changed it');
  });

  // The two tests below read the real bd and dolt; a machine without them (CI runs this tier before installing bd) skips them.
  const toolsPresent = (): boolean => bdAvailable() && spawnSync('dolt', ['version'], { stdio: 'ignore' }).status === 0;

  test('not choosing changes nothing: both stay on in the isolated home', async function () {
    if (!toolsPresent()) {
      console.log('SKIPPED: bd and dolt are not both installed');
      this.skip();
    }
    assert.strictEqual(await applyUsageMetricsChoice(run, { type: 'choose', mode: 'stealthOff' }), undefined);
    assert.deepStrictEqual(await readUsageMetrics(run), { bdOn: true, doltOn: true });
  });

  test('the switch on turns both off, and the switch off turns both back on, read back from bd and Dolt', async function () {
    if (!toolsPresent()) {
      console.log('SKIPPED: bd and dolt are not both installed');
      this.skip();
    }
    const off = await applyUsageMetricsChoice(run, { type: 'choose', mode: 'stealthOff', usageMetricsOff: true });
    assert.strictEqual(off?.ok, true, off?.message);
    assert.deepStrictEqual(await readUsageMetrics(run), { bdOn: false, doltOn: false });
    assert.match(await run('bd', ['metrics']), /Anonymous usage metrics: OFF/);
    assert.strictEqual((await run('dolt', ['config', '--global', '--get', 'metrics.disabled'])).trim(), 'true');
    assert.ok(fs.existsSync(path.join(home, '.dolt', 'config_global.json')), "Dolt's config is in the isolated home");
    assert.ok(fs.existsSync(path.join(home, '.config', 'bd', 'config.yaml')), "bd's config is in the isolated home");

    const on = await applyUsageMetricsChoice(run, { type: 'choose', mode: 'stealthOff', usageMetricsOff: false });
    assert.strictEqual(on?.ok, true, on?.message);
    assert.deepStrictEqual(await readUsageMetrics(run), { bdOn: true, doltOn: true });
    assert.match(await run('bd', ['metrics']), /Anonymous usage metrics: ON/);
    assert.strictEqual((await run('dolt', ['config', '--global', '--get', 'metrics.disabled'])).trim(), 'false');
  });
});
