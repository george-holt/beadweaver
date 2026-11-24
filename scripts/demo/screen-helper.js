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
const fs = require('node:fs');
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

/*
 * DXGI's own output list for adapter 0 (bw-vzhd.20): ffmpeg's ddagrab picks a monitor by *DXGI* output index on the
 * d3d11va device's adapter (adapter 0 by default), and that order is not Screen.AllScreens' order (on the capture
 * machine Screen index 0 is the left 1080p monitor while DXGI output 0 is the primary 4K one). Plain vtable calls
 * rather than [ComImport] interfaces: the slots used are IUnknown::Release (2), IDXGIFactory1::EnumAdapters1 (12),
 * IDXGIAdapter::EnumOutputs (7) and IDXGIOutput::GetDesc (7).
 */
const DXGI_OUTPUTS_CS = `
using System;
using System.Runtime.InteropServices;
public static class BwDxgiOutputs {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr factory);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct OutputDesc {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        public int Left, Top, Right, Bottom, AttachedToDesktop, Rotation;
        public IntPtr Monitor;
    }
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int EnumFn(IntPtr self, uint i, out IntPtr item);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int DescFn(IntPtr self, out OutputDesc desc);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate uint ReleaseFn(IntPtr self);
    static T Slot<T>(IntPtr obj, int slot) {
        IntPtr vtbl = Marshal.ReadIntPtr(obj);
        return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(vtbl, slot * IntPtr.Size), typeof(T));
    }
    static void Release(IntPtr obj) { Slot<ReleaseFn>(obj, 2)(obj); }
    public static string Report() {
        SetProcessDpiAwarenessContext(new IntPtr(-4)); // physical pixels, as getScreens
        var iid = new Guid("770aae78-f26f-4dba-a829-253c83d1b387"); // IDXGIFactory1
        IntPtr factory, adapter;
        if (CreateDXGIFactory1(ref iid, out factory) != 0) throw new Exception("CreateDXGIFactory1 failed");
        var sb = new System.Text.StringBuilder("[");
        if (Slot<EnumFn>(factory, 12)(factory, 0, out adapter) == 0) {
            IntPtr output;
            for (uint i = 0; Slot<EnumFn>(adapter, 7)(adapter, i, out output) == 0; i++) {
                OutputDesc d;
                Slot<DescFn>(output, 7)(output, out d);
                Release(output);
                if (i > 0) sb.Append(",");
                sb.AppendFormat("{{\\"index\\":{0},\\"device\\":\\"{1}\\",\\"x\\":{2},\\"y\\":{3},\\"width\\":{4},\\"height\\":{5}}}",
                    i, d.DeviceName.Replace("\\\\", "\\\\\\\\"), d.Left, d.Top, d.Right - d.Left, d.Bottom - d.Top);
            }
            Release(adapter);
        }
        Release(factory);
        sb.Append("]");
        return sb.ToString();
    }
}`;

/** Adapter 0's DXGI outputs (ddagrab's `output_idx` space): index, device name and physical desktop bounds. */
function getDxgiOutputs() {
  const code = `Add-Type -TypeDefinition @'\n${DXGI_OUTPUTS_CS}\n'@; [BwDxgiOutputs]::Report()`;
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
 * non-functional; see the module header), then by default maximizes it there (`placementScript`). SWP_NOACTIVATE|
 * SWP_NOZORDER: repositioning itself does not steal focus or restack the window; the SW_MAXIMIZE that follows does
 * activate it (the window's initial, brief appearance on the primary monitor before this call runs is a separate,
 * undocumented-away limitation -- see docs/testing.md).
 */
const WIN32_WIN_CS = `
[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, int[] rect);
[DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, int[] rect);
[DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, int[] point);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);
[DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, int[] value, int size);
[DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hWnd, int attr, ref int value, int size);
`;

/**
 * The SetWindowPos rect that makes a window's *visible* frame land exactly on `target` (bw-vzhd.19): Windows 10/11
 * windows carry invisible resize borders (~7px at 100%, ~11px at 150%, usually left/right/bottom only) inside
 * their GetWindowRect, so placing the window rect itself on `target` left a strip of desktop and drop shadow inside
 * the region the promo capture records. `windowRect` is GetWindowRect and `frameRect` is
 * DWMWA_EXTENDED_FRAME_BOUNDS, both measured after a first move onto `target`'s monitor (the border scales with
 * that monitor's DPI); each side grows by its own border width.
 */
function outerRectFor(target, windowRect, frameRect) {
  const left = frameRect.left - windowRect.left;
  const top = frameRect.top - windowRect.top;
  const right = windowRect.right - frameRect.right;
  const bottom = windowRect.bottom - frameRect.bottom;
  return { x: target.x - left, y: target.y - top, width: target.width + left + right, height: target.height + top + bottom };
}

/**
 * The PowerShell that measures the window's client area in screen pixels into `$clientRect` (bw-dwuv): the part under the
 * native title bar and the window frame, which is all a client-area take records.
 */
const CLIENT_MEASURE_PS = `$cr = New-Object int[] 4
$cp = New-Object int[] 2
[Win32.Win32Win]::GetClientRect($h, $cr) | Out-Null
[Win32.Win32Win]::ClientToScreen($h, $cp) | Out-Null
$clientRect = @{ left = $cp[0]; top = $cp[1]; right = $cp[0] + $cr[2]; bottom = $cp[1] + $cr[3] }`;

/**
 * The SetWindowPos rect that makes the window's *client area* the size of `target` (bw-dwuv), with the window's top-left
 * on `target`'s: each side grows by what the window rect has beyond the client rect (the native title bar on top, the
 * frame on the other three). `clientRect` and `windowRect` (GetWindowRect) are measured after a first move onto
 * `target`'s monitor. The window's left edge moves out by the frame's own left width, so the client area starts at
 * `target.x`; its top stays at `target.y`, so the title bar fills the strip above the client area and the client area
 * lies `clientOffset.top` below `target.y` (never above the screen). `clientOffset` is where the client area starts,
 * from the window's top-left.
 */
function clientOuterRectFor(target, windowRect, clientRect) {
  const left = clientRect.left - windowRect.left;
  const top = clientRect.top - windowRect.top;
  const right = windowRect.right - clientRect.right;
  const bottom = windowRect.bottom - clientRect.bottom;
  return { x: target.x - left, y: target.y, width: target.width + left + right, height: target.height + top + bottom, clientOffset: { left, top } };
}

/**
 * The PowerShell that places the window: SetWindowPos onto `rect` (which is also what picks the monitor), then, unless
 * `maximize` is false, ShowWindow(SW_MAXIMIZE) on the same handle so the window is in the real Windows maximized state
 * on that monitor (bw-vzhd.23) rather than a restored window sized to fill it -- no resize frame, no rounded corners,
 * and the visible frame is exactly the work area. Reports IsZoomed and both rects for `checkMaximized`.
 */
function placementScript(storagePath, rect, { maximize = true } = {}) {
  const q = storagePath.replace(/'/g, "''");
  return `
Add-Type -Name Win32Win -Namespace Win32 -MemberDefinition '${WIN32_WIN_CS}'
[Win32.Win32Win]::SetProcessDpiAwarenessContext([IntPtr]-4) | Out-Null
$procs = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${q}') -and $_.Name -notmatch 'node' }
$target = $null
foreach ($p in $procs) {
  $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
  if ($gp -and $gp.MainWindowHandle -ne [IntPtr]::Zero) { $target = $gp; break }
}
if (-not $target) { Write-Output (ConvertTo-Json @{ ok = $false; reason = 'no window handle found'; candidates = ($procs | Select-Object ProcessId,Name,CommandLine) } -Compress); exit 0 }
$h = $target.MainWindowHandle
# DWMWA_WINDOW_CORNER_PREFERENCE (33) = DWMWCP_DONOTROUND (1): Windows 11's rounded corners would otherwise show
# four small wedges of desktop at the corners of the recorded region (bw-vzhd.19).
$square = 1
[Win32.Win32Win]::DwmSetWindowAttribute($h, 33, [ref]$square, 4) | Out-Null
${maximize ? `# SW_RESTORE (9) first if already maximized: SetWindowPos on a maximized window would leave it maximized on its old monitor.
if ([Win32.Win32Win]::IsZoomed($h)) { [Win32.Win32Win]::ShowWindow($h, 9) | Out-Null }
` : ''}# SWP_NOACTIVATE (0x0010) | SWP_NOZORDER (0x0004): reposition/resize only, no focus or z-order change.
$ok = [Win32.Win32Win]::SetWindowPos($h, [IntPtr]::Zero, ${rect.x}, ${rect.y}, ${rect.width}, ${rect.height}, 0x0014)
${maximize ? `# SW_MAXIMIZE (3): maximizes on the monitor SetWindowPos just put the window on (and activates it).
[Win32.Win32Win]::ShowWindow($h, 3) | Out-Null
# HWND_TOPMOST (-1), SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE (0x0013) (bw-vzhd.14): maximized is not on top -- a take of
# shot 2 filmed the person's own app over an IsZoomed VS Code -- so the recorded window stays above every other one.
[Win32.Win32Win]::SetWindowPos($h, [IntPtr]-1, 0, 0, 0, 0, 0x0013) | Out-Null
[Win32.Win32Win]::SetForegroundWindow($h) | Out-Null
` : ''}$zoomed = [bool][Win32.Win32Win]::IsZoomed($h)
# GWL_EXSTYLE (-20) & WS_EX_TOPMOST (0x8).
$topmost = ([Win32.Win32Win]::GetWindowLongPtr($h, -20).ToInt64() -band 0x8) -ne 0
$win = New-Object int[] 4
$frame = New-Object int[] 4
[Win32.Win32Win]::GetWindowRect($h, $win) | Out-Null
# DWMWA_EXTENDED_FRAME_BOUNDS (9): the visible frame, without the invisible resize borders.
[Win32.Win32Win]::DwmGetWindowAttribute($h, 9, $frame, 16) | Out-Null
# Named fields, not the int[] itself: Windows PowerShell 5.1's ConvertTo-Json wraps such an array as {value, Count}.
$winRect = @{ left = $win[0]; top = $win[1]; right = $win[2]; bottom = $win[3] }
$frameRect = @{ left = $frame[0]; top = $frame[1]; right = $frame[2]; bottom = $frame[3] }
${CLIENT_MEASURE_PS}
Write-Output (ConvertTo-Json @{ ok = [bool]$ok; zoomed = $zoomed; topmost = $topmost; pid = $target.Id; title = $target.MainWindowTitle; hwnd = [int64]$h; windowRect = $winRect; frameRect = $frameRect; clientRect = $clientRect } -Compress)
`;
}

/**
 * Whether a maximizing placement's report (`placementScript`'s JSON) shows the window maximized onto `rect`, the
 * target work area: IsZoomed, the visible frame (DWMWA_EXTENDED_FRAME_BOUNDS) equal to `rect`, and the window rect
 * (which overhangs by the hidden borders when maximized) covering it.
 */
function checkMaximized(moved, rect) {
  if (!moved.zoomed) return { ok: false, reason: 'IsZoomed is false after ShowWindow(SW_MAXIMIZE)' };
  const f = moved.frameRect || {};
  const w = moved.windowRect || {};
  if (f.left !== rect.x || f.top !== rect.y || f.right !== rect.x + rect.width || f.bottom !== rect.y + rect.height) {
    return { ok: false, reason: `maximized frame ${JSON.stringify(f)} is not the target work area ${JSON.stringify(rect)}` };
  }
  if (w.left > rect.x || w.top > rect.y || w.right < rect.x + rect.width || w.bottom < rect.y + rect.height) {
    return { ok: false, reason: `window rect ${JSON.stringify(w)} does not cover the target work area ${JSON.stringify(rect)}` };
  }
  return { ok: true };
}

/**
 * Places the window on `rect` and, by default, maximizes it there (bw-vzhd.23). `maximize: false` keeps the older
 * restored-window path, which grows the window by its invisible borders so the visible frame fills `rect`
 * (bw-vzhd.19). `run` is injectable so tests never touch a real window.
 */
function moveWindowToRect(storagePath, rect, { maximize = true, client = false, run = runPowerShellJson } = {}) {
  const moved = run(placementScript(storagePath, rect, { maximize: maximize && !client }));
  if (!moved.ok) return moved;
  if (client) return fitClientArea(moved, rect, run);
  if (maximize) {
    const check = checkMaximized(moved, rect);
    return check.ok ? moved : { ...moved, ok: false, reason: check.reason };
  }
  if (!moved.windowRect || !moved.frameRect) return moved;
  const outer = outerRectFor(rect, moved.windowRect, moved.frameRect);
  if (outer.x === rect.x && outer.y === rect.y && outer.width === rect.width && outer.height === rect.height) return moved;
  // Second pass: grow the window rect by its invisible borders so the visible frame fills `rect` exactly.
  const regrow = `
Add-Type -Name Win32Win -Namespace Win32 -MemberDefinition '${WIN32_WIN_CS}'
[Win32.Win32Win]::SetProcessDpiAwarenessContext([IntPtr]-4) | Out-Null
$ok = [Win32.Win32Win]::SetWindowPos([IntPtr]${moved.hwnd}, [IntPtr]::Zero, ${outer.x}, ${outer.y}, ${outer.width}, ${outer.height}, 0x0014)
Write-Output (ConvertTo-Json @{ ok = [bool]$ok } -Compress)
`;
  return { ...moved, ok: run(regrow).ok, outer };
}

/**
 * The client-area placement (bw-dwuv): a window with a native title bar, grown so what is *under* the title bar is exactly
 * `rect`'s size, its top-left corner at `rect`'s x/y. The recorder films that client area (`clientRect` in the result),
 * so the window title and menu above it are never in the take. The window is never maximized (a maximized window fills
 * the work area, title bar included). Not ok when the client area does not come out the size of `rect`.
 */
function fitClientArea(moved, rect, run) {
  if (!moved.windowRect || !moved.clientRect) return { ...moved, ok: false, reason: 'the placement reported no window or client rect' };
  const outer = clientOuterRectFor(rect, moved.windowRect, moved.clientRect);
  const regrow = `
Add-Type -Name Win32Win -Namespace Win32 -MemberDefinition '${WIN32_WIN_CS}'
[Win32.Win32Win]::SetProcessDpiAwarenessContext([IntPtr]-4) | Out-Null
$h = [IntPtr]${moved.hwnd}
$ok = [Win32.Win32Win]::SetWindowPos($h, [IntPtr]::Zero, ${outer.x}, ${outer.y}, ${outer.width}, ${outer.height}, 0x0014)
${CLIENT_MEASURE_PS}
Write-Output (ConvertTo-Json @{ ok = [bool]$ok; clientRect = $clientRect } -Compress)
`;
  const fitted = run(regrow);
  const c = fitted.clientRect;
  if (!fitted.ok || !c) return { ...moved, ok: false, reason: 'SetWindowPos could not size the client area', outer };
  if (c.right - c.left !== rect.width || c.bottom - c.top !== rect.height) {
    return { ...moved, ok: false, clientRect: c, outer, reason: `client area ${c.right - c.left}x${c.bottom - c.top} is not the target ${rect.width}x${rect.height}` };
  }
  return { ...moved, clientRect: c, outer };
}

function runPowerShellJson(code) {
  const stdout = execFileSync('powershell', ['-NoProfile', '-Command', code], { encoding: 'utf8' });
  return JSON.parse(stdout.trim().split('\n').pop());
}

/**
 * Parks the mouse cursor at physical pixel `(x, y)` via `System.Windows.Forms.Cursor.Position` (bw-vzhd.19): left
 * wherever it happened to be, it can sit mid-screen over a still-loading view and show VS Code's busy cursor for
 * the camera. Best effort, like `moveWindowToRect`: a demo run must not fail over where the cursor ends up.
 */
function moveCursorTo(x, y) {
  const code = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x}, ${y})`;
  execFileSync('powershell', ['-NoProfile', '-Command', code], { encoding: 'utf8' });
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
 * Records a placement's result at BW_DEMO_PLACEMENT_FILE when set (bw-vzhd.14: capture-all.js reads it to check a
 * take started with the window maximized). Undefined fields are dropped by JSON. Best effort, like the move itself.
 */
function writePlacement(env, result) {
  if (!env.BW_DEMO_PLACEMENT_FILE) return;
  try {
    fs.writeFileSync(env.BW_DEMO_PLACEMENT_FILE, `${JSON.stringify(result, null, 2)}\n`);
  } catch (err) {
    console.warn(`screen-helper: could not write ${env.BW_DEMO_PLACEMENT_FILE}: ${err.message}`);
  }
}

/**
 * The inside-the-launched-window half of the mechanism: reads what `resolveScreenEnv` put in the environment
 * (BW_DEMO_SCREEN_RECT, matched to the right window via BW_DEMO_STORAGE -- the --user-data-dir/--storage the
 * launcher passed) and moves it, same as dispatch-layout-walkthrough.ts's own inline version. Never throws: a
 * demo or test run whose window couldn't be found/moved should still run, not fail outright over placement.
 * `moveFn` is injectable so tests can exercise this without a real window.
 */
function moveWindowFromEnv(env = process.env, moveFn = moveWindowToRect, cursorFn = moveCursorTo) {
  if (!env.BW_DEMO_SCREEN_RECT) return;
  if (!env.BW_DEMO_STORAGE) {
    console.warn('screen-helper: BW_DEMO_SCREEN_RECT set without BW_DEMO_STORAGE; cannot find the window to move');
    return;
  }
  let physical;
  let offscreen = false;
  let maximize = true;
  let client = false;
  try {
    ({ physical, offscreen = false, maximize = true, client = false } = JSON.parse(env.BW_DEMO_SCREEN_RECT));
  } catch (err) {
    console.warn(`screen-helper: BW_DEMO_SCREEN_RECT is not valid JSON (${err.message})`);
    return;
  }
  try {
    // Never maximize a parked window: SW_MAXIMIZE would put it on the nearest monitor, over the person's work. A rect that
    // says `maximize: false` (a window shaped shorter than its screen, bw-vjme) is placed as a restored window on it.
    // `client` (bw-dwuv): the rect is the size of what is under the native title bar, not of the window.
    const moved = moveFn(env.BW_DEMO_STORAGE, physical, { maximize: maximize && !offscreen, ...(client && !offscreen ? { client: true } : {}) });
    writePlacement(env, { ok: Boolean(moved.ok), zoomed: Boolean(moved.zoomed), topmost: moved.topmost, reason: moved.reason, frameRect: moved.frameRect, windowRect: moved.windowRect, clientRect: moved.clientRect, target: physical });
    if (!moved.ok) {
      console.warn(`screen-helper: moveWindowToRect failed to find/move the window: ${JSON.stringify(moved)}`);
      return;
    }
    console.log(`screen-helper: placed window: IsZoomed=${moved.zoomed} windowRect=${JSON.stringify(moved.windowRect)} frameRect=${JSON.stringify(moved.frameRect)} target=${JSON.stringify(physical)}`);
  } catch (err) {
    writePlacement(env, { ok: false, zoomed: false, reason: err.message, target: physical });
    console.warn(`screen-helper: failed to move window: ${err.message}`);
    return;
  }
  // A window parked off screen (offscreenEnv) is out of the way; the person's cursor stays where they left it.
  if (offscreen) return;
  // bw-vzhd.19: parked at the window's own top-left corner pixel (frame chrome, not a control) rather than left
  // wherever it was -- a promo recording must never show the cursor idling mid-screen with a busy icon.
  try {
    cursorFn(physical.x, physical.y);
  } catch (err) {
    console.warn(`screen-helper: failed to move the cursor: ${err.message}`);
  }
}

/**
 * For a run nobody needs to watch (bw-vzhd.22: a promo dry run): the window parked just past the right edge of the
 * rightmost screen, where it keeps rendering (DevTools reads and screenshots still work) but sits on no monitor, so
 * it never covers the person's work. `{}` when no screens are reported: the window then stays where it opens.
 */
function offscreenEnv(screens) {
  if (!screens || screens.length === 0) return {};
  const right = Math.max(...screens.map((s) => s.x + s.width));
  const top = Math.min(...screens.map((s) => s.y));
  return { BW_DEMO_SCREEN_RECT: JSON.stringify({ physical: { x: right + 100, y: top, width: 1600, height: 1000 }, offscreen: true }) };
}

module.exports = {
  getScreens, getDxgiOutputs, byX, expectedDipRect, pickTargetRect, screenEnvFor, formatScreenList, moveWindowToRect, moveCursorTo,
  DEFAULT_SCREEN_INDEX, resolveScreenEnv, moveWindowFromEnv, outerRectFor, clientOuterRectFor, offscreenEnv, placementScript, checkMaximized,
};
