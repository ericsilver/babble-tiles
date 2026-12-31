// Saves a picture of one window's client area as PNG. Used to test the screen reader on the running game.
// Reads the screen only; sends no input and touches no other process's memory.
//
//   GrabWindow.exe <processName> <out.png> [info]
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

static class GrabWindow
{
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);

    static int Main(string[] a)
    {
        if (a.Length < 2) { Console.Error.WriteLine("usage: GrabWindow <processName> <out.png>"); return 2; }
        SetProcessDPIAware();
        Process[] ps = Process.GetProcessesByName(a[0]);
        if (ps.Length == 0) { Console.Error.WriteLine("process not running: " + a[0]); return 3; }
        IntPtr h = IntPtr.Zero;
        foreach (Process p in ps) if (p.MainWindowHandle != IntPtr.Zero) { h = p.MainWindowHandle; break; }
        if (h == IntPtr.Zero) { Console.Error.WriteLine("no window"); return 4; }
        RECT w, c; GetWindowRect(h, out w); GetClientRect(h, out c);
        POINT o = new POINT(); ClientToScreen(h, ref o);
        Console.WriteLine("window {0},{1} {2}x{3}  client at {4},{5} {6}x{7}  minimized={8} visible={9} foreground={10} style=0x{11:x}",
            w.L, w.T, w.R - w.L, w.B - w.T, o.X, o.Y, c.R, c.B, IsIconic(h), IsWindowVisible(h), GetForegroundWindow() == h, GetWindowLong(h, -16));
        if (IsIconic(h) || c.R < 16 || c.B < 16) { Console.Error.WriteLine("window is minimized"); return 5; }
        using (Bitmap bmp = new Bitmap(c.R, c.B, PixelFormat.Format32bppArgb))
        {
            bool ok;
            using (Graphics g = Graphics.FromImage(bmp)) { IntPtr dc = g.GetHdc(); ok = PrintWindow(h, dc, 3); g.ReleaseHdc(dc); }
            Console.WriteLine("PrintWindow ok={0}", ok);
            bmp.Save(a[1], ImageFormat.Png);
        }
        return 0;
    }
}
