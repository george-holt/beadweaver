'use strict';

/*
 * The extest template without a network (bw-cpbw). `npm run demo:verify-graph` (and every extest demo) needs a VS Code
 * and a ChromeDriver in <tmp>/bw-extest-template. extest fetches both, which fails offline, and its offline mode
 * cannot read VS Code 1.141+ (ThirdPartyNotices.txt sits under a hashed folder), and a half-extracted download left
 * a template that existed but could not start. So the template is built from what `npm test` already cached in the
 * main checkout's `.vscode-test` (scripts/vscode-test-cache.js), plus a ChromeDriver kept beside it from the last
 * online build, and runs with extest's --offline so nothing is looked up.
 */

const fs = require('node:fs');
const path = require('node:path');

const CODE_DIR = 'VSCode-win32-x64-archive';
const DRIVER_DIR = 'chromedriver-win64';
/** Written into a template assembled from the cache: its runs must not ask the network for a version. */
const OFFLINE_MARKER = 'bw-offline';

const supported = (platform) => platform === 'win32';
const versionKey = (v) => v.split('.').map(Number);
const newer = (a, b) => {
  const [x, y] = [versionKey(a), versionKey(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

/** A template extest can run from: a VS Code that has its executable (a partial extraction does not) and a ChromeDriver. */
function templateUsable(dir, platform = process.platform) {
  if (!supported(platform)) return fs.existsSync(dir);
  return fs.existsSync(path.join(dir, CODE_DIR, 'Code.exe')) && fs.existsSync(path.join(dir, DRIVER_DIR, 'chromedriver.exe'));
}

/** The newest complete `vscode-win32-x64-archive-<version>` in `npm test`'s cache, or undefined. */
function newestCachedCode(cacheDir, platform = process.platform) {
  if (!supported(platform)) return undefined;
  let names;
  try {
    names = fs.readdirSync(cacheDir);
  } catch {
    return undefined;
  }
  let best;
  for (const name of names) {
    const m = /^vscode-win32-x64-archive-(\d+\.\d+\.\d+)$/.exec(name);
    if (!m || !fs.existsSync(path.join(cacheDir, name, 'Code.exe'))) continue;
    if (!best || newer(m[1], best.version)) best = { version: m[1], dir: path.join(cacheDir, name) };
  }
  return best;
}

/** The ChromeDriver folder kept in the cache by `saveChromedriver`, or undefined. */
function cachedChromedriver(cacheDir) {
  const dir = path.join(cacheDir, DRIVER_DIR);
  return fs.existsSync(path.join(dir, 'chromedriver.exe')) ? dir : undefined;
}

/** Keeps a built template's ChromeDriver in the cache so a later run can build offline. Best effort. */
function saveChromedriver(template, cacheDir) {
  const from = path.join(template, DRIVER_DIR);
  if (!fs.existsSync(path.join(from, 'chromedriver.exe')) || cachedChromedriver(cacheDir)) return false;
  try {
    fs.cpSync(from, path.join(cacheDir, DRIVER_DIR), { recursive: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds `template` from the cache: VS Code, ChromeDriver, ThirdPartyNotices.txt hoisted to where extest looks for it,
 * and the offline marker. Returns the VS Code version used, or undefined when the cache lacks either piece (nothing written).
 */
function assembleFromCache(cacheDir, template, platform = process.platform) {
  const code = newestCachedCode(cacheDir, platform);
  const driver = cachedChromedriver(cacheDir);
  if (!code || !driver) return undefined;
  const codeOut = path.join(template, CODE_DIR);
  fs.cpSync(code.dir, codeOut, { recursive: true });
  fs.cpSync(driver, path.join(template, DRIVER_DIR), { recursive: true });
  // VS Code 1.141+ nests resources/ under a hashed folder; extest reads <code>/resources/app/ThirdPartyNotices.txt.
  const flat = path.join(codeOut, 'resources', 'app', 'ThirdPartyNotices.txt');
  if (!fs.existsSync(flat)) {
    for (const e of fs.readdirSync(codeOut, { withFileTypes: true })) {
      const nested = path.join(codeOut, e.name, 'resources', 'app', 'ThirdPartyNotices.txt');
      if (e.isDirectory() && fs.existsSync(nested)) {
        fs.mkdirSync(path.dirname(flat), { recursive: true });
        fs.copyFileSync(nested, flat);
        break;
      }
    }
  }
  fs.writeFileSync(path.join(template, OFFLINE_MARKER), code.version);
  return code.version;
}

/** Adds --offline to `setup-and-run` for a template assembled from the cache. */
function withOffline(args, template) {
  if (args[0] !== 'setup-and-run' || args.includes('--offline') || args.includes('-f')) return args;
  return fs.existsSync(path.join(template, OFFLINE_MARKER)) ? [...args, '--offline'] : args;
}

/** True when a thrown error looks like the Dispatch panel not being ready yet (the post-launch flake: the palette
 *  refuses the command, or the webview iframe has not appeared). */
function isLaunchFlake(err) {
  return /ElementNotInteractable|StaleElementReference|element not interactable|webview iframe was not found/i.test(`${err?.name ?? ''} ${err?.message ?? ''}`);
}

/** Runs `fn`, and once more if it fails with the launch flake after `settle()`. Any other error, or a second failure, propagates. */
async function retryLaunchFlake(fn, settle = async () => {}) {
  try {
    return await fn();
  } catch (e) {
    if (!isLaunchFlake(e)) throw e;
    await settle();
    return fn();
  }
}

module.exports = { CODE_DIR, DRIVER_DIR, OFFLINE_MARKER, templateUsable, newestCachedCode, cachedChromedriver, saveChromedriver, assembleFromCache, withOffline, isLaunchFlake, retryLaunchFlake };
