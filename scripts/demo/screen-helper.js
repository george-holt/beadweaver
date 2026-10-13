'use strict';
/*
 * Places a demo window on a chosen monitor (bw-jgbf). Empirical findings (close reason has the full numbers):
 *
 *   - window.moveTo/resizeTo (the old dispatch-layout-walkthrough.ts hack) and WebDriver's
 *     manage().window().setRect()/maximize() all have NO effect on an extest-launched VS Code window: Chromium
 *     ignores moveTo/resizeTo on a window it did not open itself, and VS Code's Electron does not implement
 *     Browser.getWindowForTarget (same error as the already-known maximize() failure, bw-jkgc).
 *   - A native Win32 SetWindowPos call on the window's own OS handle DOES work, across monitors of different
 *     scale factors: Windows sends the per-monitor DPI change and Chromium/VS Code re-renders at the new scale
 *     on its own (confirmed moving onto both a same-scale and a different-scale monitor).
 *   - The screen list must come from a Per-Monitor-V2 DPI *aware* query (SetProcessDpiAwarenessContext(-4) before
 *     Screen.AllScreens/GetDpiForMonitor): an unaware query returns inconsistent units (origins in one space,
 *     sizes in another) and must not be used. SetWindowPos itself needs physical-pixel coordinates.
 *   - What the renderer reports back (window.screenX/screenY/outerWidth/outerHeight) is in Chromium's own DIP
 *     screen-coordinate space, which lays out monitors by concatenating each one's own DIP size (physical size /
 *     that monitor's own scale) in left-to-right physical order -- not simply physical-origin / own-scale. See
 *     dipOriginX below; this module only handles a single horizontal row of monitors (this user's setup), not
 *     stacked/mixed arrangements.
 */
const { execFileSync } = require('node:child_process');

const SCREEN_INFO_CS = `
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public static class BwScreenInfo {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    public static string Report() {
        SetProcessDpiAwarenessContext(new IntPtr(-4)); // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2: physical pixels, real per-monitor DPI
        var screens = Screen.AllScreens;
        var sb = new System.Text.StringBuilder("[");
        for (int i = 0; i < screens.Length; i++) {
            var s = screens[i];
            var pt = new POINT { X = s.Bounds.X + 10, Y = s.Bounds.Y + 10 };
            uint dx, dy;
            GetDpiForMonitor(MonitorFromPoint(pt, 2), 0, out dx, out dy);
            if (i > 0) sb.Append(",");
            sb.AppendFormat(
                "{{\\"index\\":{0},\\"primary\\":{1},\\"x\\":{2},\\"y\\":{3},\\"width\\":{4},\\"height\\":{5}," +
                "\\"workX\\":{6},\\"workY\\":{7},\\"workWidth\\":{8},\\"workHeight\\":{9},\\"scale\\":{10}}}",
                i, s.Primary ? "true" : "false", s.Bounds.X, s.Bounds.Y, s.Bounds.Width, s.Bounds.Height,
                s.WorkingArea.X, s.WorkingArea.Y, s.WorkingArea.Width, s.WorkingArea.Height, dx / 96.0);
        }
        sb.Append("]");
        return sb.ToString();
    }
}`;

/** Every monitor's physical-pixel bounds/working area and real scale factor, DPI-order as Windows enumerates them. */
function getScreens() {
  const code = `Add-Type -TypeDefinition @'\n${SCREEN_INFO_CS}\n'@ -ReferencedAssemblies System.Windows.Forms,System.Drawing,System.Drawing.Primitives; [BwScreenInfo]::Report()`;
  const stdout = execFileSync('powershell', ['-NoProfile', '-Command', code], { encoding: 'utf8' });
  return JSON.parse(stdout.trim());
}

/** `screens` sorted left-to-right by physical x (the only arrangement this module understands). */
function byX(screens) {
  return [...screens].sort((a, b) => a.x - b.x);
}

/**
 * The DIP-space rectangle Chromium will report (window.screenX/screenY/outerWidth/outerHeight) once the window
 * fills screen `target`'s work area, given the full `screens` list (used to compute target's DIP x-origin: the
 * sum of every monitor to its left's own DIP width, physical width / that monitor's own scale).
 */
function expectedDipRect(screens, target) {
  const left = byX(screens).filter((s) => s.x < target.x);
  const dipOriginX = left.reduce((sum, s) => sum + s.width / s.scale, 0);
  const dipOriginY = target.y / target.scale; // single horizontal row only; see module header
  return {
    x: dipOriginX + (target.workX - target.x) / target.scale,
    y: dipOriginY + (target.workY - target.y) / target.scale,
    width: target.workWidth / target.scale,
    height: target.workHeight / target.scale,
  };
}

/**
 * Picks the target monitor's fill rectangle (physical, for moveWindowToRect, and its DIP equivalent, for
 * verifying window.json) from `screens` and a `choice` (a 1-based index in `screens`' own order, or 'primary').
 * `choice` of undefined/null means "no screen chosen": returns `{ rect: null, notice: null }`, today's behaviour.
 * An out-of-range index falls back the same way, with a notice to print (this function is pure: it returns the
 * notice string rather than printing it, so it stays unit-testable without a console).
 */
function pickTargetRect(screens, choice) {
  if (choice === undefined || choice === null || choice === '') return { rect: null, notice: null };
  let target;
  if (choice === 'primary') {
    target = screens.find((s) => s.primary);
    if (!target) return { rect: null, notice: `no primary screen reported among ${screens.length}; leaving the window where it opens` };
  } else {
    const i = Number(choice);
    if (!Number.isInteger(i) || i < 1 || i > screens.length) {
      return { rect: null, notice: `BW_DEMO_SCREEN=${choice} is not a valid 1-based screen index (${screens.length} screen(s) reported); leaving the window where it opens` };
    }
    target = byX(screens)[i - 1];
  }
  const physical = { x: target.workX, y: target.workY, width: target.workWidth, height: target.workHeight };
  return { rect: { physical, dip: expectedDipRect(screens, target), scale: target.scale, index: target.index }, notice: null };
}

/**
 * The environment variables to add for a run (BW_DEMO_SCREEN_RECT, when a screen was chosen), or `{}` when
 * `choice` is unset -- today's behaviour, unchanged. Pure given `screens`; callers pass `getScreens()`.
 */
function screenEnvFor(choice, screens) {
  const { rect, notice } = pickTargetRect(screens, choice);
  if (notice) console.warn(`screen-helper: ${notice}`);
  if (!rect) return {};
  return { BW_DEMO_SCREEN_RECT: JSON.stringify(rect) };
}

/** Prints `screens` as the --list-screens table: 1-based index, size, position, scale, primary flag. */
function formatScreenList(screens) {
  return byX(screens)
    .map((s, i) => `${i + 1}  ${s.width}x${s.height}+${s.x}+${s.y}  scale ${s.scale}${s.primary ? '  PRIMARY' : ''}`)
    .join('\n');
}

/**
 * Moves and resizes the VS Code window whose process command line contains `storagePath` to a physical-pixel
 * rect, via Win32 SetWindowPos (window.moveTo/resizeTo and WebDriver's set-window-rect are both confirmed
 * non-functional; see the module header). SWP_NOACTIVATE|SWP_NOZORDER: repositioning must not itself steal focus
 * or restack the window (the window's initial, brief appearance on the primary monitor before this call runs is
 * a separate, undocumented-away limitation -- see docs/testing.md).
 */
function moveWindowToRect(storagePath, rect) {
  const q = storagePath.replace(/'/g, "''");
  const code = `
Add-Type -Name Win32Win -Namespace Win32 -MemberDefinition '
[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
'
[Win32.Win32Win]::SetProcessDpiAwarenessContext([IntPtr]-4) | Out-Null
$procs = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${q}') -and $_.Name -notmatch 'node' }
$target = $null
foreach ($p in $procs) {
  $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
  if ($gp -and $gp.MainWindowHandle -ne [IntPtr]::Zero) { $target = $gp; break }
}
if (-not $target) { Write-Output (ConvertTo-Json @{ ok = $false; reason = 'no window handle found'; candidates = ($procs | Select-Object ProcessId,Name,CommandLine) } -Compress); exit 0 }
# SWP_NOACTIVATE (0x0010) | SWP_NOZORDER (0x0004): reposition/resize only, no focus or z-order change.
$ok = [Win32.Win32Win]::SetWindowPos($target.MainWindowHandle, [IntPtr]::Zero, ${rect.x}, ${rect.y}, ${rect.width}, ${rect.height}, 0x0014)
Write-Output (ConvertTo-Json @{ ok = [bool]$ok; pid = $target.Id; title = $target.MainWindowTitle } -Compress)
`;
  const stdout = execFileSync('powershell', ['-NoProfile', '-Command', code], { encoding: 'utf8' });
  return JSON.parse(stdout.trim().split('\n').pop());
}

/**
 * The project's one default monitor (bw-zdns): every launch site that doesn't get an explicit BW_DEMO_SCREEN
 * resolves to this instead of leaving the window wherever VS Code opens it. Change it here; nothing else names
 * the number 3.
 */
const DEFAULT_SCREEN_INDEX = '3';

/**
 * The env vars to add for a VS Code launch (see `screenEnvFor`), resolving `choice` (BW_DEMO_SCREEN by default)
 * against the real screen list, or DEFAULT_SCREEN_INDEX when `choice` is unset -- the single place every launch
 * site asks "which monitor" (bw-zdns). Never throws: the native screen query is Windows-only (Win32
 * SetWindowPos/DPI APIs via `getScreens`), so on any other platform, or if the query itself fails, this falls
 * back the same way an invalid index does -- a console notice, `{}` returned, the window left where it opens.
 * `screensFn`/`platform` are injectable so tests can exercise every branch without a real OS or PowerShell.
 */
function resolveScreenEnv({ choice = process.env.BW_DEMO_SCREEN, screensFn = getScreens, platform = process.platform } = {}) {
  const resolved = choice ?? DEFAULT_SCREEN_INDEX;
  if (platform !== 'win32') {
    console.warn(`screen-helper: monitor placement is Windows-only (platform is "${platform}"); leaving the window where it opens`);
    return {};
  }
  let screens;
  try {
    screens = screensFn();
  } catch (err) {
    console.warn(`screen-helper: could not query screens (${err.message}); leaving the window where it opens`);
    return {};
  }
  return screenEnvFor(resolved, screens);
}

/**
 * The inside-the-launched-window half of the mechanism: reads what `resolveScreenEnv` put in the environment
 * (BW_DEMO_SCREEN_RECT, matched to the right window via BW_DEMO_STORAGE -- the --user-data-dir/--storage the
 * launcher passed) and moves it, same as dispatch-layout-walkthrough.ts's own inline version. Never throws: a
 * demo or test run whose window couldn't be found/moved should still run, not fail outright over placement.
 * `moveFn` is injectable so tests can exercise this without a real window.
 */
function moveWindowFromEnv(env = process.env, moveFn = moveWindowToRect) {
  if (!env.BW_DEMO_SCREEN_RECT) return;
  if (!env.BW_DEMO_STORAGE) {
    console.warn('screen-helper: BW_DEMO_SCREEN_RECT set without BW_DEMO_STORAGE; cannot find the window to move');
    return;
  }
  let physical;
  try {
    physical = JSON.parse(env.BW_DEMO_SCREEN_RECT).physical;
  } catch (err) {
    console.warn(`screen-helper: BW_DEMO_SCREEN_RECT is not valid JSON (${err.message})`);
    return;
  }
  try {
    const moved = moveFn(env.BW_DEMO_STORAGE, physical);
    if (!moved.ok) console.warn(`screen-helper: moveWindowToRect failed to find/move the window: ${JSON.stringify(moved)}`);
  } catch (err) {
    console.warn(`screen-helper: failed to move window: ${err.message}`);
  }
}

module.exports = {
  getScreens, byX, expectedDipRect, pickTargetRect, screenEnvFor, formatScreenList, moveWindowToRect,
  DEFAULT_SCREEN_INDEX, resolveScreenEnv, moveWindowFromEnv,
};
