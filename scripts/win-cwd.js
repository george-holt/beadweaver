'use strict';
/**
 * Which Windows processes have their working directory inside a folder (bw-ybxd). A process's cwd locks its folder
 * (rmdir fails with EBUSY) but is not in its command line, so `Get-CimInstance Win32_Process` cannot name the holder:
 * the CI log's "processes naming it" list never did. The cwd is read from the process's PEB (x64, same-session
 * processes this user may open); a process that cannot be opened or is 32-bit is skipped.
 *
 *   cwdHolders(root) -> [{ pid, name, cwd }] for every process whose cwd is `root` or below it; [] off Windows.
 */
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const CSHARP = `
using System; using System.Runtime.InteropServices; using System.Diagnostics;
public static class BwCwd {
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr a, byte[] b, IntPtr n, out IntPtr r);
  [DllImport("kernel32.dll")] static extern bool IsWow64Process(IntPtr h, out bool w);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int c, byte[] b, int n, out int r);
  static byte[] Read(IntPtr h, long a, int n) { var b = new byte[n]; IntPtr r; return ReadProcessMemory(h, (IntPtr)a, b, (IntPtr)n, out r) ? b : null; }
  public static string Cwd(int pid) {
    IntPtr h = OpenProcess(0x0410, false, pid); // QUERY_INFORMATION | VM_READ
    if (h == IntPtr.Zero) return null;
    try {
      bool wow; if (IsWow64Process(h, out wow) && wow) return null;
      var pbi = new byte[48]; int len;
      if (NtQueryInformationProcess(h, 0, pbi, 48, out len) != 0) return null;
      long peb = BitConverter.ToInt64(pbi, 8);
      var pp = Read(h, peb + 0x20, 8); if (pp == null) return null;
      long up = BitConverter.ToInt64(pp, 0);
      var us = Read(h, up + 0x38, 16); if (us == null) return null; // CurrentDirectory.DosPath: UNICODE_STRING
      int n = BitConverter.ToUInt16(us, 0); long buf = BitConverter.ToInt64(us, 8);
      if (n == 0) return null;
      var s = Read(h, buf, n); return s == null ? null : System.Text.Encoding.Unicode.GetString(s);
    } finally { CloseHandle(h); }
  }
}`;

const SCRIPT = `
Add-Type -TypeDefinition @'
${CSHARP}
'@
foreach ($p in [System.Diagnostics.Process]::GetProcesses()) {
  $c = $null
  try { $c = [BwCwd]::Cwd($p.Id) } catch {}
  if ($c) { "$($p.Id)\`t$($p.ProcessName)\`t$c" }
}`;

const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();

function cwdHolders(root) {
  if (process.platform !== 'win32') return [];
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
  let out;
  try {
    out = execFileSync(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8', timeout: 60000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { return []; }
  const base = norm(root);
  const holders = [];
  for (const line of out.split(/\r?\n/)) {
    const [pid, name, cwd] = line.split('\t');
    if (!cwd) continue;
    const c = norm(cwd);
    if (c === base || c.startsWith(base + path.sep)) holders.push({ pid: Number(pid), name, cwd });
  }
  return holders;
}

module.exports = { cwdHolders };
