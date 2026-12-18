#!/usr/bin/env node
'use strict';

/*
 * Screenshots the slides' pages and measures their text (bw-xevr), in one headless browser run through its DevTools protocol.
 *
 *   node scripts/demo/explainer/shoot.js <jobs.json>
 *
 * jobs.json: { browser, profile, width, height, items: [{ from, output, transparent?, clip? }] } -- `from` an absolute page path,
 * `output` the PNG to write, `transparent` to keep the page's transparency (a caption), `clip` { x, y, width, height } to
 * keep only that part. Prints a JSON array with one entry per item: the page's measurements (slide-pages.js LINT_EXPR).
 *
 * Why a protocol and not the browser's own flags: Edge's headless `--dump-dom` writes nothing to a pipe or a file on Windows (its
 * launcher hands the page to a child and exits), so the only way to read a page's layout back is the DevTools port. Taking the
 * screenshot through it too means one browser start for every slide, and it waits for the page's fonts before it shoots.
 * slides.js runs this synchronously (execFileSync), so `npm run demo:explainer-slides` stays a plain command.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { LINT_EXPR } = require('./slide-pages.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A DevTools connection: `send(method, params, sessionId)` resolves with the result, `once(event)` with the event's params. */
function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const waiting = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(`${m.error.message} (${JSON.stringify(m.error)})`));
      else resolve(m.result);
    } else if (m.method) {
      for (const w of waiting.filter((x) => x.event === m.method && x.session === m.sessionId)) w.resolve(m.params);
    }
  });
  return new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve({
      send: (method, params = {}, sessionId) => new Promise((res, rej) => {
        const n = ++id;
        pending.set(n, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
      }),
      once: (event, session) => new Promise((resolve2) => waiting.push({ event, session, resolve: resolve2 })),
      close: () => ws.close(),
    }));
    ws.addEventListener('error', () => reject(new Error(`cannot connect to ${url}`)));
  });
}

async function main(jobFile) {
  const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
  fs.mkdirSync(job.profile, { recursive: true });
  const child = spawn(job.browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${job.profile}`, `--window-size=${job.width},${job.height}`, 'about:blank'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  // The browser writes its port and its protocol path into the profile once it is listening.
  const portFile = path.join(job.profile, 'DevToolsActivePort');
  let port;
  let wsPath;
  for (let i = 0; i < 120 && !port; i++) {
    if (fs.existsSync(portFile)) [port, wsPath] = fs.readFileSync(portFile, 'utf8').split(/\r?\n/);
    else await sleep(250);
  }
  if (!port) throw new Error(`the browser did not open its DevTools port in ${job.profile}`);
  const cdp = await connect(`ws://127.0.0.1:${port}${wsPath}`);
  const results = [];
  try {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const on = (method, params) => cdp.send(method, params, sessionId);
    await on('Page.enable');
    for (const item of job.items) {
      await on('Emulation.setDeviceMetricsOverride', { width: job.width, height: job.height, deviceScaleFactor: 1, mobile: false });
      // Transparent: no page background at all, so the PNG keeps its alpha; otherwise the default (white) under the page's own paper.
      await on('Emulation.setDefaultBackgroundColorOverride', item.transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
      const loaded = cdp.once('Page.loadEventFired', sessionId);
      await on('Page.navigate', { url: `file:///${item.from.replace(/\\/g, '/')}` });
      await loaded;
      const { result, exceptionDetails } = await on('Runtime.evaluate', { expression: LINT_EXPR, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(`measuring ${item.from}: ${exceptionDetails.text} ${exceptionDetails.exception?.description ?? ''}`);
      results.push(result.value);
      const shot = await on('Page.captureScreenshot', { format: 'png', ...(item.clip ? { clip: { ...item.clip, scale: 1 } } : {}), captureBeyondViewport: false });
      fs.writeFileSync(item.output, Buffer.from(shot.data, 'base64'));
    }
  } finally {
    try { await cdp.send('Browser.close'); } catch { /* it closes the socket under us */ }
    cdp.close();
  }
  process.stdout.write(JSON.stringify(results));
}

if (require.main === module) {
  main(process.argv[2]).then(() => process.exit(0), (err) => {
    console.error('shoot failed:', err);
    process.exit(1);
  });
}

module.exports = { main };
