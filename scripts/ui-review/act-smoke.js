#!/usr/bin/env node
'use strict';
/*
 * Smoke test of `act` against a real review window (bw-nuym):  npm run ui-review:act-input-smoke
 *
 * What a fake window cannot show: that act's input is trusted. Opens the Gates page on the area-rule fixture and checks
 *   1. key: Tab moves focus off <body> and ArrowDown on the focused scope picker changes it (CDP Input, not page script);
 *   2. select: choosing kit-hooks in the scope picker lists the AI review rule under Merge, choosing docs does not.
 * Everything runs in the isolated window (window.js assertIsolated); nothing touches a real repo or the live bead store.
 * Exits non-zero on any problem.
 */
const { createServer } = require('./mcp-server.js');
const { openWindow } = require('./window.js');

const problems = [];
const check = (ok, what) => { if (!ok) problems.push(what); else console.log(`ok: ${what}`); };

async function main() {
  const w = await openWindow({ log: (m) => console.log(`ui-review ${m}`) });
  const server = createServer({ openWindow: async () => w, fixtures: require('./fixtures/gates.js'), log: () => {} });
  let id = 0;
  const call = async (name, args) => {
    const r = await server.handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
    if (r.error) throw new Error(`${name}: ${r.error.message}`);
    if (r.result.isError) throw new Error(r.result.content.map((c) => c.text).join('\n'));
    return r.result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  };
  // The webview's document state, read straight from the page.
  const probe = (expr) => w.act({ eval: `(() => { const d = document_; return ${expr}; })()`, target: 'webview' });
  // The Merge gate's section of the visible text: from its heading to the next gate's.
  const merge = (text) => (text.slice(text.indexOf('# visible text')).match(/\nMerge\n[\s\S]*?(?=\nLanded\n|$)/) ?? [''])[0];
  // The entries that apply to the chosen scope: the Merge section before the project view's "Rules for particular areas"
  // list (which names every area rule whatever is chosen, so it must not count as the rule applying).
  const applying = (text) => merge(text).split('Rules for particular areas')[0];
  // The page re-draws after the extension host answers the change message, which can take longer than act's own wait:
  // re-read it (a hover changes nothing) until `done` holds, so a stale snapshot is not mistaken for the answer.
  const settled = async (first, done) => {
    let text = first;
    for (let i = 0; i < 10 && !done(text); i++) text = await call('act', { action: 'hover', text: 'Show the policy for' });
    return text;
  };

  try {
    for (const theme of ['dark', 'hc']) {
      await call('show', { screen: 'gates', fixture: 'area-rule', theme });

      // ---- key is trusted: Tab moves focus, ArrowDown changes a focused drop-down
      check(await probe(`d.activeElement === d.body || d.activeElement === null`), `${theme}: nothing is focused before the first Tab`);
      await call('act', { action: 'key', key: 'Tab' });
      const afterTab = await probe(`d.activeElement && d.activeElement !== d.body ? d.activeElement.tagName + '#' + d.activeElement.id : ''`);
      check(afterTab !== '', `${theme}: Tab moved focus to an element (${afterTab})`);
      await w.act({ eval: `document_.getElementById('scope').focus()`, target: 'webview' });
      check(await probe(`d.getElementById('scope').value`) === 'project', `${theme}: the scope picker starts on the whole project`);
      await call('act', { action: 'key', key: 'ArrowDown' });
      const afterDown = await probe(`d.getElementById('scope').value`);
      check(afterDown === 'area:kit-hooks', `${theme}: ArrowDown moved the focused scope picker to ${afterDown}`);

      // ---- select: the area-rule scope check
      await call('show', { screen: 'gates', fixture: 'area-rule', theme });
      const kit = await settled(await call('act', { action: 'select', selector: '#scope', text: 'kit-hooks' }), (t) => /AI review/i.test(applying(t)));
      check(/AI review/i.test(applying(kit)), `${theme}: with kit-hooks chosen, the Merge policy lists the AI review rule as applying`);
      // Once the page is on docs the rule is in neither list; the project view (before the select took) has it in the second.
      const docs = await settled(await call('act', { action: 'select', target_text: 'Show the policy for', text: 'docs' }), (t) => !/AI review/i.test(merge(t)));
      check(!/AI review/i.test(merge(docs)), `${theme}: with docs chosen, the Merge policy does not list it`);
      check(/Merge/.test(merge(docs)), `${theme}: the Merge policy is still shown for docs`);
    }
  } finally {
    await server.close();
  }
}

main().then(
  () => {
    if (problems.length) {
      console.error(`act-smoke FAILED:\n  ${problems.join('\n  ')}`);
      process.exit(1);
    }
    console.log('act-smoke ok');
  },
  (e) => {
    console.error('act-smoke failed:', e);
    process.exit(1);
  },
);
