// The Windows launcher (bw-dhns.5): runs a command at Low integrity, so Windows refuses its writes, and those of every
// process it starts, everywhere but in the folders given. build.js compiles it on the user's machine (C# 5: the
// compiler Windows includes). Why Low integrity, and what it does not stop: docs/spikes/windows-confinement/README.md.
//
//   confine.exe [--write <path>]... [--protect <file>]... [--env <NAME=value>]... [--path <dir>]... -- <program> [args...]
//   confine.exe --plan <file> -- <program> [args...]
//   confine.exe --close <path>...
//
// --write    the command may write here: a folder, or one file in a folder that stays closed. It stays open to any Low
//            process until --close.
// --protect  a file in an opened folder the command may not change, rename or delete (git's pointer files).
// --env      a variable of the command's environment (bw-dhns.6: TEMP and the caches, redirected into opened folders).
// --path     a folder put first on the command's PATH.
// --plan     the options above, one per line in a UTF-8 file, so that a launch line stays short.
// Its own failures: exit 250 and a "confine: " line on stderr, with nothing started. Otherwise the command's exit
// code and its own standard handles, so the launcher adds no output.
//
// Nothing here runs a program found by name: it runs unconfined with a current folder a session can write.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

static class Confine
{
    [StructLayout(LayoutKind.Sequential)] struct SID_AND_ATTRIBUTES { public IntPtr Sid; public uint Attributes; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct STARTUPINFO {
        public int cb; public string lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError; }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int pid, tid; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct WIN32_FIND_DATA {
        // the three FILETIMEs as uint pairs: as long they would be padded to 8 bytes and shift every later field
        public uint attributes, created1, created2, accessed1, accessed2, written1, written2, sizeHigh, sizeLow, reparseTag, reserved;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string shortName; }

    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int n);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll")] static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr FindFirstFile(string path, out WIN32_FIND_DATA data);
    [DllImport("kernel32.dll")] static extern bool FindClose(IntPtr h);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr t);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr t, uint access, IntPtr attr, int level, int type, out IntPtr n);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr t, int cls, IntPtr info, int len);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSid(string s, out IntPtr sid);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessAsUser(IntPtr t, string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);

    const int Failed = 250;

    static int Main(string[] args)
    {
        string report = null;
        try {
            if (args.Length > 0 && args[0] == "--close") {
                var closing = new List<string>();
                for (int i = 1; i < args.Length; i++) closing.Add(RealPath(args[i], !File.Exists(args[i])));
                // every folder is tried: one that cannot be changed must not leave the others open
                var left = new List<string>();
                foreach (var dir in closing) {
                    string failure = Icacls(dir, "/setintegritylevel", Inherited(dir) + "M");
                    if (failure != null) left.Add(failure);
                }
                Require(left.Count == 0 ? null : string.Join("; ", left));
                return 0;
            }
            if (args.Length > 1 && args[0] == "--plan") {
                // Why nothing started, for the extension to show on the bead: the terminal closes with the message.
                report = args[1] + ".error";
                File.Delete(report);
                var planned = new List<string>(File.ReadAllLines(args[1], Encoding.UTF8));
                planned.RemoveAll(line => line.Length == 0);
                for (int i = 2; i < args.Length; i++) planned.Add(args[i]);
                args = planned.ToArray();
            }
            var write = new List<string>();
            var protect = new List<string>();
            var env = new List<string>();
            var first = new List<string>();
            int at = 0;
            for (; at < args.Length && args[at] != "--"; at += 2) {
                var into = args[at] == "--write" ? write : args[at] == "--protect" ? protect : args[at] == "--env" ? env : args[at] == "--path" ? first : null;
                if (into == null || at + 1 >= args.Length) throw new Exception("unknown argument " + args[at]);
                into.Add(into == env || into == first ? args[at + 1] : RealPath(args[at + 1], into == write && !File.Exists(args[at + 1])));
            }
            if (at + 1 >= args.Length) throw new Exception("no command: expected -- <program> [args...]");

            string self = typeof(Confine).Assembly.Location;
            foreach (var dir in write)
                if (self.StartsWith(dir.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase))
                    throw new Exception("the launcher is inside " + dir + ", where the command could replace it");

            string me = "*" + WindowsIdentity.GetCurrent().User.Value;
            var shut = new List<string>();
            string said = null;
            foreach (var dir in write) {
                string failure = Open(dir, me);
                if (failure != null) { shut.Add(dir); said = failure; }
            }
            if (shut.Count > 0) {
                var fix = shut.ConvertAll(dir => "icacls \"" + dir + "\" /grant \"" + me + ":(OI)(CI)F\"");
                throw new Exception("cannot open " + string.Join(", ", shut) + " to the session: the user's Windows account does not own " +
                    "what it cannot open, or lacks Full control of it. To fix, run from an administrator prompt: " + string.Join(" ; ", fix) +
                    " (or set sessionBoundary to off). " + said.Replace("\r", "").Replace("\n", " "));
            }
            foreach (var file in protect) {
                Require(Icacls(file, "/setintegritylevel", "M"));
                // without this the file can be renamed away, or another renamed over it, by the folder's delete-child right
                Require(Icacls(Path.GetDirectoryName(file), "/deny", me + ":(DC)"));
            }

            // inherited by the command: CreateProcessAsUser is given no environment block of its own
            foreach (var pair in env) {
                int eq = pair.IndexOf('=');
                if (eq < 1) throw new Exception("--env needs NAME=value, not " + pair);
                Environment.SetEnvironmentVariable(pair.Substring(0, eq), pair.Substring(eq + 1));
            }
            if (first.Count > 0) Environment.SetEnvironmentVariable("PATH", string.Join(";", first) + ";" + Environment.GetEnvironmentVariable("PATH"));

            var command = new StringBuilder();
            for (int i = at + 1; i < args.Length; i++) { if (i > at + 1) command.Append(' '); command.Append(Quote(args[i])); }
            return Run(command);
        } catch (Exception e) {
            Console.Error.WriteLine("confine: " + e.Message);
            if (report != null) try { File.WriteAllText(report, e.Message); } catch (Exception) { }
            return Failed;
        }
    }

    // The full path, refused if a junction or symlink is anywhere on it. A command can replace a folder it may write
    // with a junction, and the next launch would then open whatever that points to.
    static string RealPath(string given, bool folder)
    {
        string full = Path.GetFullPath(given);
        if (full.Length > Path.GetPathRoot(full).Length) full = full.TrimEnd('\\');
        if (folder ? !Directory.Exists(full) : !File.Exists(full)) throw new Exception("no such " + (folder ? "folder: " : "file: ") + given);
        string root = Path.GetPathRoot(full);
        for (string p = full; p != null && p.Length > root.Length; p = Path.GetDirectoryName(p)) {
            WIN32_FIND_DATA data;
            IntPtr h = FindFirstFile(p, out data);
            if (h == new IntPtr(-1)) throw new Exception("cannot inspect " + p + ": " + new Win32Exception(Marshal.GetLastWin32Error()).Message);
            FindClose(h);
            // FILE_ATTRIBUTE_REPARSE_POINT with a name-surrogate tag; OneDrive's placeholders are reparse points without it
            if ((data.attributes & 0x400) != 0 && (data.reparseTag & 0x20000000) != 0) throw new Exception(p + " is a junction or symlink: give the real path");
        }
        return full;
    }

    // What a folder's entry passes down to its contents; a file has none.
    static string Inherited(string path) { return Directory.Exists(path) ? "(OI)(CI)" : ""; }

    // null when the folder or file is open to Low processes, else what icacls said
    static string Open(string dir, string me)
    {
        if (Icacls(dir, "/setintegritylevel", Inherited(dir) + "L") == null) return null;
        // Labelling needs full control, and on a second drive the user often holds Modify only. A user who owns the
        // folder can grant it without admin rights; on another account's folder both are refused.
        return Icacls(dir, "/grant", me + ":" + Inherited(dir) + "F") ?? Icacls(dir, "/setintegritylevel", Inherited(dir) + "L");
    }

    // null when it worked, else what icacls said
    static string Icacls(string path, string verb, string value)
    {
        var start = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "icacls.exe"), Quote(path) + " " + verb + " " + Quote(value));
        start.UseShellExecute = false;
        start.RedirectStandardInput = start.RedirectStandardOutput = start.RedirectStandardError = true;
        start.WorkingDirectory = Environment.SystemDirectory;
        using (var p = Process.Start(start)) {
            p.StandardInput.Close();
            var errors = p.StandardError.ReadToEndAsync();
            string said = p.StandardOutput.ReadToEnd() + errors.Result;
            p.WaitForExit();
            return p.ExitCode == 0 ? null : "icacls " + verb + " " + value + " on " + path + " exit " + p.ExitCode + ": " + said.Trim();
        }
    }

    static void Require(string failure) { if (failure != null) throw new Exception(failure); }

    static void Check(bool ok, string what) { if (!ok) throw new Exception(what + " failed: " + new Win32Exception(Marshal.GetLastWin32Error()).Message); }

    static int Run(StringBuilder command)
    {
        IntPtr self, token, low;
        Check(OpenProcessToken(GetCurrentProcess(), 0xF01FF, out self), "OpenProcessToken");
        Check(DuplicateTokenEx(self, 0xF01FF, IntPtr.Zero, 2, 1, out token), "DuplicateTokenEx");
        Check(ConvertStringSidToSid("S-1-16-4096", out low), "ConvertStringSidToSid"); // Low integrity
        var label = new SID_AND_ATTRIBUTES { Sid = low, Attributes = 0x20 };
        IntPtr info = Marshal.AllocHGlobal(Marshal.SizeOf(label));
        Marshal.StructureToPtr(label, info, false);
        Check(SetTokenInformation(token, 25, info, Marshal.SizeOf(label) + 12), "SetTokenInformation");

        var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(si); si.dwFlags = 0x100; // STARTF_USESTDHANDLES
        si.hStdInput = GetStdHandle(-10); si.hStdOutput = GetStdHandle(-11); si.hStdError = GetStdHandle(-12);
        foreach (var h in new[] { si.hStdInput, si.hStdOutput, si.hStdError }) SetHandleInformation(h, 1, 1);
        // Ctrl+C reaches the command too; the launcher stays to hand on its exit code.
        Console.CancelKeyPress += (s, e) => e.Cancel = true;
        PROCESS_INFORMATION pi;
        Check(CreateProcessAsUser(token, null, command, IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, null, ref si, out pi), "CreateProcessAsUser");
        WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
        uint code; GetExitCodeProcess(pi.hProcess, out code);
        return unchecked((int)code);
    }

    // one argument, as the C runtime splits a command line
    static string Quote(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"', '\n' }) < 0) return a;
        var b = new StringBuilder("\""); int slashes = 0;
        foreach (char c in a) {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') { b.Append('\\', slashes * 2 + 1); b.Append('"'); }
            else { b.Append('\\', slashes); b.Append(c); }
            slashes = 0;
        }
        b.Append('\\', slashes * 2); b.Append('"'); return b.ToString();
    }
}
