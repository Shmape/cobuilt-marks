# Lists the windows of one program: visible or not, left out of screen pictures or not (affinity 17), style bits.
param([int]$ProgramId)
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class Win {
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", SetLastError = true)] static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  public static List<string> All(uint want) {
    var list = new List<string>();
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == want && IsWindowVisible(h)) {
        uint a = 99; bool ok = GetWindowDisplayAffinity(h, out a);
        var c = new StringBuilder(100); GetClassName(h, c, 100);
        RECT r; GetWindowRect(h, out r);
        list.Add(c + " " + (r.r - r.l) + "x" + (r.b - r.t) + " affinity=" + (ok ? a.ToString() : "error " + Marshal.GetLastWin32Error()) + " exstyle=0x" + GetWindowLongPtr(h, -20).ToString("X"));
      }
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
[Win]::All([uint32]$ProgramId)
