// Spike launcher (bw-dhns.3, see README.md). Not product code: bw-dhns.5 builds the launcher.
//   confine.exe <mode> <sessionSid> <exe> [args...]   mode: none | low | restricted | restricted-strict
//   confine.exe grant <sessionSid> <dir>...           (restricted modes: icacls refuses an unmapped SID)
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

static class Confine
{
    [StructLayout(LayoutKind.Sequential)] struct SID_AND_ATTRIBUTES { public IntPtr Sid; public uint Attributes; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct STARTUPINFO {
        public int cb; public string lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError; }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int pid, tid; }
    [StructLayout(LayoutKind.Sequential)] struct EXPLICIT_ACCESS { public uint perms; public int mode; public uint inherit; public TRUSTEE trustee; }
    [StructLayout(LayoutKind.Sequential)] struct TRUSTEE { public IntPtr multiple; public int multipleOp, form, type; public IntPtr sid; }

    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int n);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll")] static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr t);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr t, uint access, IntPtr attr, int level, int type, out IntPtr n);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr t, int cls, IntPtr info, int len);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr t, int cls, IntPtr info, int len, out int ret);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool CreateRestrictedToken(IntPtr t, uint flags, int nd, IntPtr d, int np, IntPtr p, int nr, SID_AND_ATTRIBUTES[] r, out IntPtr n);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSid(string s, out IntPtr sid);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern uint SetEntriesInAcl(int n, EXPLICIT_ACCESS[] e, IntPtr old, out IntPtr acl);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessAsUser(IntPtr t, string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcess(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);

    static void Check(bool ok, string what) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error(), what + " failed: " + new Win32Exception(Marshal.GetLastWin32Error()).Message); }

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

    static IntPtr TokenInfo(IntPtr token, int cls)
    {
        int len; GetTokenInformation(token, cls, IntPtr.Zero, 0, out len);
        IntPtr p = Marshal.AllocHGlobal(len);
        Check(GetTokenInformation(token, cls, p, len, out len), "GetTokenInformation " + cls);
        return p;
    }

    static IntPtr LogonSid(IntPtr token)
    {
        IntPtr p = TokenInfo(token, 2); // TokenGroups
        int count = Marshal.ReadInt32(p);
        int size = Marshal.SizeOf(typeof(SID_AND_ATTRIBUTES));
        for (int i = 0; i < count; i++) {
            var g = (SID_AND_ATTRIBUTES)Marshal.PtrToStructure(IntPtr.Add(p, IntPtr.Size + i * size), typeof(SID_AND_ATTRIBUTES));
            if ((g.Attributes & 0xC0000000) == 0xC0000000) return g.Sid;
        }
        throw new Exception("no logon SID");
    }

    static IntPtr Sid(string s) { IntPtr p; Check(ConvertStringSidToSid(s, out p), "ConvertStringSidToSid " + s); return p; }

    static int Main(string[] args)
    {
        try {
            if (args[0] == "grant") {
                var who = new System.Security.Principal.SecurityIdentifier(args[1]);
                for (int i = 2; i < args.Length; i++) {
                    var acl = System.IO.Directory.GetAccessControl(args[i], System.Security.AccessControl.AccessControlSections.Access);
                    acl.AddAccessRule(new System.Security.AccessControl.FileSystemAccessRule(who,
                        System.Security.AccessControl.FileSystemRights.Modify,
                        System.Security.AccessControl.InheritanceFlags.ContainerInherit | System.Security.AccessControl.InheritanceFlags.ObjectInherit,
                        System.Security.AccessControl.PropagationFlags.None, System.Security.AccessControl.AccessControlType.Allow));
                    System.IO.Directory.SetAccessControl(args[i], acl);
                }
                return 0;
            }
            string mode = args[0], sessionSid = args[1];
            var cmd = new StringBuilder();
            for (int i = 2; i < args.Length; i++) { if (i > 2) cmd.Append(' '); cmd.Append(Quote(args[i])); }

            var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(si); si.dwFlags = 0x100; // STARTF_USESTDHANDLES
            si.hStdInput = GetStdHandle(-10); si.hStdOutput = GetStdHandle(-11); si.hStdError = GetStdHandle(-12);
            foreach (var h in new[] { si.hStdInput, si.hStdOutput, si.hStdError }) SetHandleInformation(h, 1, 1);
            PROCESS_INFORMATION pi;

            if (mode == "none") {
                Check(CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, null, ref si, out pi), "CreateProcess");
            } else {
                IntPtr self, token;
                Check(OpenProcessToken(GetCurrentProcess(), 0xF01FF, out self), "OpenProcessToken");
                if (mode == "low") {
                    Check(DuplicateTokenEx(self, 0xF01FF, IntPtr.Zero, 2, 1, out token), "DuplicateTokenEx");
                    var label = new SID_AND_ATTRIBUTES { Sid = Sid("S-1-16-4096"), Attributes = 0x20 };
                    IntPtr p = Marshal.AllocHGlobal(Marshal.SizeOf(label));
                    Marshal.StructureToPtr(label, p, false);
                    Check(SetTokenInformation(token, 25, p, Marshal.SizeOf(label) + 12), "SetTokenInformation integrity");
                } else {
                    IntPtr logon = LogonSid(self), session = Sid(sessionSid);
                    var list = new System.Collections.Generic.List<SID_AND_ATTRIBUTES> {
                        new SID_AND_ATTRIBUTES { Sid = session }, new SID_AND_ATTRIBUTES { Sid = logon } };
                    if (mode == "restricted") list.Add(new SID_AND_ATTRIBUTES { Sid = Sid("S-1-1-0") });
                    // DISABLE_MAX_PRIVILEGE | LUA_TOKEN | WRITE_RESTRICTED
                    Check(CreateRestrictedToken(self, 0x1 | 0x4 | 0x8, 0, IntPtr.Zero, 0, IntPtr.Zero, list.Count, list.ToArray(), out token), "CreateRestrictedToken");
                    // New objects (pipes, events) must pass the write check too: add both SIDs to the default DACL.
                    IntPtr dacl = TokenInfo(token, 6); // TokenDefaultDacl
                    var add = new EXPLICIT_ACCESS[2]; IntPtr[] who = { logon, session };
                    for (int i = 0; i < 2; i++) add[i] = new EXPLICIT_ACCESS { perms = 0x10000000, mode = 1, inherit = 0, trustee = new TRUSTEE { form = 0, type = 0, sid = who[i] } };
                    IntPtr acl; uint rc = SetEntriesInAcl(2, add, Marshal.ReadIntPtr(dacl), out acl);
                    if (rc != 0) throw new Win32Exception((int)rc);
                    IntPtr box = Marshal.AllocHGlobal(IntPtr.Size); Marshal.WriteIntPtr(box, acl);
                    Check(SetTokenInformation(token, 6, box, IntPtr.Size), "SetTokenInformation default DACL");
                }
                Check(CreateProcessAsUser(token, null, cmd, IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, null, ref si, out pi), "CreateProcessAsUser");
            }
            WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
            uint code; GetExitCodeProcess(pi.hProcess, out code);
            return unchecked((int)code);
        } catch (Exception e) { Console.Error.WriteLine("confine: " + e.Message); return 250; }
    }
}
