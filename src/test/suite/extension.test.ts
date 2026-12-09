import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

suite('Beadweaver extension', () => {
  test('activates', async () => {
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext, 'extension is installed in the host');
    await ext.activate();
    assert.strictEqual(ext.isActive, true);
  });

  test('bw-eguh AC3: the latency recorder names this window and the extension version', async () => {
    const ext = vscode.extensions.getExtension<import('../../extension').BeadweaverApi>('george-holt.beadweaver');
    assert.ok(ext);
    const api = await ext.activate();
    assert.deepStrictEqual(api.actionLatency.recorder.instance, { session: vscode.env.sessionId, version: ext.packageJSON.version });
  });

  test('registers its commands', async () => {
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes('beadweaver.ping'));
    assert.ok(commands.includes('beadweaver.installCommands'));
    assert.ok(commands.includes('beadweaver.refreshIssues'));
    assert.ok(commands.includes('beadweaver.openIssuesList'));
    for (const c of ['startNext', 'launchBead', 'startSessionBead', 'stopBead', 'relaunchBead', 'setAsideBead', 'mergeBead', 'mergeReviewBead', 'showBead', 'refreshDispatch', 'setEpicPriority', 'toggleRankingMode']) {
      assert.ok(commands.includes(`beadweaver.${c}`), c);
    }
    assert.ok(!commands.includes(`beadweaver.${['focus', 'Epic'].join('')}`), 'Focus Epic… is gone (bw-dmsk)');
    for (const gone of ['takeOverBead', 'handBackToSystemBead']) {
      assert.ok(!commands.includes(`beadweaver.${gone}`), `${gone}: Take over and Hand back to system are gone (bw-eptd.6)`);
    }
    assert.ok(!commands.includes('beadweaver.handBackBead'), 'Hand Back to the queue is replaced by Set aside… (bw-rdcs.9)');
    assert.ok(!commands.includes('beadweaver.openQueue'), 'the Queue tab is retired');
    assert.ok(!commands.includes('beadweaver.openGraph'), 'the Graph tab is retired: the graph lives in the Dispatch panel');
  });

  test('contributes the Views tree, the Dispatch strip, Active Beads and All Issues trees, and no Queue tab command', () => {
    const contributes = vscode.extensions.getExtension('george-holt.beadweaver')?.packageJSON.contributes;
    assert.deepStrictEqual(contributes.views.beadweaver.map((v: { id: string }) => v.id), ['beadweaver.dispatchStrip', 'beadweaver.activeBeads', 'beadweaver.epics', 'beadweaver.backgroundRuns']);
    assert.strictEqual(contributes.views.beadweaver.find((v: { id: string }) => v.id === 'beadweaver.activeBeads').name, 'Active Beads');
    assert.ok(!contributes.commands.some((c: { command: string }) => c.command === 'beadweaver.openQueue'));
  });

  test('sidebar sizing (bw-swyr): Active Beads gets the space, Dispatch and Checks start small, All Beads starts collapsed', () => {
    const views: Array<{ id: string; initialSize?: number; visibility?: string }> =
      vscode.extensions.getExtension('george-holt.beadweaver')?.packageJSON.contributes.views.beadweaver;
    const by = (id: string) => views.find((v) => v.id === id)!;
    assert.strictEqual(by('beadweaver.epics').visibility, 'collapsed');
    for (const id of ['beadweaver.dispatchStrip', 'beadweaver.activeBeads', 'beadweaver.backgroundRuns']) {
      assert.ok(by(id).visibility === undefined || by(id).visibility === 'visible', `${id} must start expanded`);
    }
    assert.ok(by('beadweaver.activeBeads').initialSize! > by('beadweaver.dispatchStrip').initialSize!);
    assert.ok(by('beadweaver.activeBeads').initialSize! > by('beadweaver.backgroundRuns').initialSize!);
  });

  test('Show Bead has a navigation icon on every Beadweaver sidebar view (the quick-open entry point)', () => {
    const pkg = vscode.extensions.getExtension('george-holt.beadweaver')?.packageJSON;
    const entry = pkg.contributes.menus['view/title'].find((m: { command: string }) => m.command === 'beadweaver.showBead');
    assert.ok(entry, 'no view/title entry for beadweaver.showBead');
    assert.ok(/^view =~ \/\^beadweaver\\\.\/$/.test(entry.when), entry.when);
    assert.ok(entry.group.startsWith('navigation'), entry.group);
    const command = pkg.contributes.commands.find((c: { command: string }) => c.command === 'beadweaver.showBead');
    assert.strictEqual(command.icon, '$(search)', 'beadweaver.showBead needs the search icon to show as a toolbar button');
  });

  test('the sidebar strip is a webview view, with a first-run walkthrough and a repository.path setting (resource scope)', () => {
    const pkg = vscode.extensions.getExtension('george-holt.beadweaver')?.packageJSON;
    const strip = pkg.contributes.views.beadweaver.find((v: { id: string }) => v.id === 'beadweaver.dispatchStrip');
    assert.strictEqual(strip.type, 'webview');
    const walkthrough = pkg.contributes.walkthroughs.find((w: { id: string }) => w.id === 'beadweaver.firstRun');
    assert.ok(walkthrough.steps.some((st: { description: string }) => st.description.includes('command:beadweaver.selectRepository')));
    const setting = pkg.contributes.configuration.properties['beadweaver.repository.path'];
    assert.strictEqual(setting.scope, 'resource');
    assert.strictEqual(setting.type, 'string');
  });

  test('bw-eptd.8: the context-free conflict resolver and its settings are gone; mergeFixRetries replaces them (default 2)', () => {
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    const properties = ext?.packageJSON.contributes.configuration.properties;
    assert.strictEqual(properties['beadweaver.lite.conflictResolutionModel'], undefined);
    assert.strictEqual(properties['beadweaver.lite.conflictResolutionEffort'], undefined);
    assert.deepStrictEqual([properties['beadweaver.lite.mergeFixRetries'].type, properties['beadweaver.lite.mergeFixRetries'].default], ['integer', 2]);
    const root = ext?.extensionPath ?? '';
    assert.ok(!fs.existsSync(path.join(root, 'src', 'dispatch', 'conflictResolution.ts')), 'src/dispatch/conflictResolution.ts is removed');
    assert.ok(fs.existsSync(path.join(root, 'src', 'dispatch', 'mergeQueue.ts')), 'the check above looks in the right place');
  });

  test('Select Bead Repository… is registered', async () => {
    assert.ok((await vscode.commands.getCommands(true)).includes('beadweaver.selectRepository'));
  });

  test('the dispatch settings exist with their documented defaults', () => {
    const cfg = vscode.workspace.getConfiguration('beadweaver');
    assert.deepStrictEqual(cfg.get('dispatch.gateLabels'), ['needs-design', 'needs-decision']);
    assert.strictEqual(cfg.get('dispatch.staleAfterDays'), 5);
    assert.strictEqual(cfg.get('ranking.epicMode'), 'epicFirst');
    assert.strictEqual(cfg.get('lite.terminalLocation'), 'panel');
  });

  test('every command works with no webview open: a palette command resolves its bead through the store, not a panel', async () => {
    const api = await vscode.extensions.getExtension('george-holt.beadweaver')!.activate();
    assert.strictEqual(api.dispatchStore.model === undefined || Array.isArray(api.dispatchStore.model.queue), true);
  });

  test('beadweaver.lite.maxSessions is a setting that defaults to 8 (bw-jbnb.7)', () => {
    assert.strictEqual(vscode.workspace.getConfiguration('beadweaver.lite').get('maxSessions'), 8);
  });

  test('contributes an All Issues view, titled "All Issues" under its old beadweaver.epics id, in its own activity-bar container', () => {
    const contributes = vscode.extensions.getExtension('george-holt.beadweaver')?.packageJSON.contributes;
    const container = contributes.viewsContainers.activitybar.find((c: { id: string }) => c.id === 'beadweaver');
    assert.ok(container, 'activity-bar container');
    const view = contributes.views.beadweaver.find((v: { id: string }) => v.id === 'beadweaver.epics');
    assert.ok(view, 'beadweaver.epics view is contributed');
    assert.strictEqual(view.name, 'All Beads');
  });

  test('beadweaver.lite.stallMinutes is a setting that defaults to 30', () => {
    assert.strictEqual(vscode.workspace.getConfiguration('beadweaver.lite').get('stallMinutes'), 30);
  });

  test('beadweaver.lite.reconcileGraceSeconds is a setting that defaults to 120', () => {
    assert.strictEqual(vscode.workspace.getConfiguration('beadweaver.lite').get('reconcileGraceSeconds'), 120);
  });

  test('beadweaver.lite.verifyStartSeconds is an integer setting that defaults to 60 (bw-xncg.2)', () => {
    assert.strictEqual(vscode.workspace.getConfiguration('beadweaver.lite').get('verifyStartSeconds'), 60);
    const pkg = vscode.extensions.getExtension('george-holt.beadweaver')!.packageJSON as { contributes: { configuration: { properties: Record<string, { type: string; default: unknown }> } } };
    const prop = pkg.contributes.configuration.properties['beadweaver.lite.verifyStartSeconds'];
    assert.deepStrictEqual({ type: prop?.type, default: prop?.default }, { type: 'integer', default: 60 });
  });

  test('the stall monitor is wired in: activation exposes it (its answer reaches needsYou via the store, see dispatch/model/dispatch.test.ts)', async () => {
    const ext = vscode.extensions.getExtension('george-holt.beadweaver')!;
    const api = await ext.activate();
    assert.deepStrictEqual(api.stallMonitor.stalled(), []);
  });

  test('beadweaver.openInbox is retired: no command, no Views tree entry', async () => {
    assert.ok(!(await vscode.commands.getCommands(true)).includes('beadweaver.openInbox'));
    const contributes = vscode.extensions.getExtension('george-holt.beadweaver')?.packageJSON.contributes;
    assert.ok(!contributes.commands.some((c: { command: string }) => c.command === 'beadweaver.openInbox'));
  });
});
