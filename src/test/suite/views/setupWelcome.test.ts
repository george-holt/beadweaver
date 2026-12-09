import * as assert from 'assert';
import * as fs from 'fs';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PAGE = path.join(ROOT, 'webview', 'dispatch');

/** Compiles a webview module to in-memory CommonJS and loads it (dispatchStripPage.test.ts's approach). */
function load(file: string): any {
  const entryFile = path.join(PAGE, file);
  const result = esbuildLib.buildSync({
    entryPoints: [entryFile],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    external: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  });
  const mod = new Module(entryFile, undefined);
  mod.filename = entryFile;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(entryFile));
  (mod as any)._compile(result.outputFiles[0].text, entryFile);
  return mod.exports;
}

const { SetupWelcome } = load('setupWelcome.tsx');
const html = (state: string, onSetup: () => void = () => {}) => render(h(SetupWelcome, { state, onSetup }));

suite('setup welcome (bw-feqw)', () => {
  for (const state of ['empty-no-git', 'git-no-store']) {
    test(`${state}: the welcome and its "Set up this folder" button render`, () => {
      const out = html(state);
      assert.ok(out.includes("This folder isn't set up for Beadweaver yet") || out.includes('This folder isn&#39;t set up for Beadweaver yet'), out);
      assert.match(out, /<button[^>]*>Set up this folder<\/button>/);
    });
  }

  test('ready: nothing renders', () => {
    assert.strictEqual(html('ready'), '');
  });

  test('nonempty-no-git: a plain not-supported-yet line and no button', () => {
    const out = html('nonempty-no-git');
    assert.match(out, /not supported yet/);
    assert.doesNotMatch(out, /<button/);
  });

  test('the button calls onSetup', () => {
    let calls = 0;
    const vnode = SetupWelcome({ state: 'empty-no-git', onSetup: () => calls++ }) as any;
    const kids = [vnode.props.children].flat(5) as any[];
    const button = kids.find((k) => k && k.type === 'button');
    assert.ok(button, 'a button');
    button.props.onClick();
    assert.strictEqual(calls, 1);
  });

  test('strip.tsx posts {type: "setup"} from the button and shows the welcome for a setup message', () => {
    const strip = fs.readFileSync(path.join(PAGE, 'strip.tsx'), 'utf8');
    assert.match(strip, /vscode\.postMessage\(\{ type: 'setup' \}\)/);
    assert.match(strip, /<SetupWelcome /);
  });

  test('the strip provider runs beadweaver.chooseSetup on a setup message, and only then', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'views', 'dispatchStrip.ts'), 'utf8');
    assert.match(src, /type === 'setup'[\s\S]{0,200}executeCommand\('beadweaver\.chooseSetup'\)/);
  });
});
