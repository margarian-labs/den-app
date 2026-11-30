Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing, System.Threading.Thread, System.Runtime -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class Rk {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }
  delegate bool EnumProc(IntPtr h, IntPtr p);

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();

  public static void Init() { SetProcessDPIAware(); }

  public static IntPtr FindWindow(uint pid) {
    IntPtr found = IntPtr.Zero, any = IntPtr.Zero;
    EnumWindows((h, p) => {
      uint wp; GetWindowThreadProcessId(h, out wp);
      if (wp != pid || !IsWindowVisible(h)) return true;
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      RECT r; GetWindowRect(h, out r);
      if (t.ToString() == "Den") { found = h; return false; }
      if (r.R - r.L > 300 && any == IntPtr.Zero) any = h;
      return true;
    }, IntPtr.Zero);
    return found != IntPtr.Zero ? found : any;
  }

  public static string Windows(uint pid) {
    var sb = new StringBuilder();
    EnumWindows((h, p) => {
      uint wp; GetWindowThreadProcessId(h, out wp);
      if (!IsWindowVisible(h) || (pid != 0 && wp != pid)) return true;
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      if (pid == 0 && t.Length == 0) return true;
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      sb.Append(h.ToInt64() + "|" + wp + "|" + c + "|" + t + ";;");
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }

  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc p, IntPtr l);
  public static string ChildHkls(IntPtr top) {
    var sb = new StringBuilder();
    EnumChildWindows(top, (h, p) => {
      uint pid; uint th = GetWindowThreadProcessId(h, out pid);
      var c = new StringBuilder(128); GetClassName(h, c, 128);
      sb.Append(c + ":" + pid + ":0x" + GetKeyboardLayout(th).ToInt64().ToString("X8") + " ");
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }

  public static void Close(IntPtr h) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);

  public static string Describe(IntPtr h) {
    if (h == IntPtr.Zero) return "none";
    uint pid; uint th = GetWindowThreadProcessId(h, out pid);
    var t = new StringBuilder(256); GetWindowText(h, t, 256);
    RECT r; GetWindowRect(h, out r);
    return "hwnd=" + h.ToInt64() + " pid=" + pid + " title=" + t + " rect=" + r.L + "," + r.T + "," + r.R + "," + r.B + " zoomed=" + IsZoomed(h) + " iconic=" + IsIconic(h);
  }

  public static uint ForegroundPid() { uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid); return pid; }
  public static IntPtr Foreground() { return GetForegroundWindow(); }

  public static string Hkl(IntPtr h) {
    uint pid; uint th = GetWindowThreadProcessId(h, out pid);
    return "0x" + GetKeyboardLayout(th).ToInt64().ToString("X8");
  }

  public static bool Focus(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    IntPtr fg = GetForegroundWindow();
    uint pid; uint fgThread = GetWindowThreadProcessId(fg, out pid);
    uint me = GetCurrentThreadId();
    uint target = GetWindowThreadProcessId(h, out pid);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    AttachThreadInput(me, fgThread, true);
    AttachThreadInput(me, target, true);
    bool ok = SetForegroundWindow(h);
    AttachThreadInput(me, target, false);
    AttachThreadInput(me, fgThread, false);
    return ok;
  }

  public static void Show(IntPtr h, int cmd) { ShowWindow(h, cmd); }

  public static void Resize(IntPtr h, int w, int hh) { SetWindowPos(h, IntPtr.Zero, 0, 0, w, hh, 0x0002 | 0x0004 | 0x0010); }

  public static int[] Rect(IntPtr h) { RECT r; GetWindowRect(h, out r); return new[] { r.L, r.T, r.R, r.B }; }

  public static int[] Client(IntPtr h) {
    RECT r; GetClientRect(h, out r);
    POINT p; p.X = 0; p.Y = 0; ClientToScreen(h, ref p);
    return new[] { p.X, p.Y, p.X + r.R, p.Y + r.B };
  }

  static void Send(INPUT i) { var a = new[] { i }; SendInput(1, a, Marshal.SizeOf(typeof(INPUT))); }

  static INPUT Key(ushort vk, ushort scan, uint flags) {
    var i = new INPUT(); i.type = 1; i.u.ki.vk = vk; i.u.ki.scan = scan; i.u.ki.flags = flags; return i;
  }

  public static void KeyEvent(int vk, int scan, bool extended, bool useScan, bool up) {
    uint f = (extended ? 1u : 0u) | (up ? 2u : 0u) | (useScan ? 8u : 0u);
    if (!useScan) scan = (int)MapVirtualKey((uint)vk, 0);
    Send(Key(useScan ? (ushort)0 : (ushort)vk, (ushort)scan, f));
  }

  public static void Unicode(char c, bool up) { Send(Key(0, c, 4u | (up ? 2u : 0u))); }

  static INPUT Mouse(uint flags, uint data) {
    var i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; return i;
  }
  public static void MoveTo(int x, int y) { SetCursorPos(x, y); }
  public static void Click(int x, int y) { SetCursorPos(x, y); System.Threading.Thread.Sleep(80); Send(Mouse(2, 0)); System.Threading.Thread.Sleep(40); Send(Mouse(4, 0)); }
  public static void Wheel(int x, int y, int delta) { SetCursorPos(x, y); System.Threading.Thread.Sleep(60); Send(Mouse(0x0800, unchecked((uint)delta))); }
}
"@

[Rk]::Init()
[void][System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms')
[void][System.Reflection.Assembly]::LoadWithPartialName('System.Drawing')

$script:tpid = 0
$script:hwnd = [IntPtr]::Zero

function Out-Line($text) { [Console]::Out.WriteLine($text); [Console]::Out.Flush() }

function Test-Foreground {
  if ($script:tpid -eq 0) { return $false }
  return ([Rk]::ForegroundPid() -eq [uint32]$script:tpid)
}

function ConvertTo-Keys($tokens, $useScan) {
  foreach ($t in $tokens) {
    $ext = $false
    if ($t.StartsWith('e')) { $ext = $true; $t = $t.Substring(1) }
    [pscustomobject]@{ Code = [int]$t; Ext = $ext; Scan = $useScan }
  }
}

function Send-Chord($keys) {
  foreach ($k in $keys) { [Rk]::KeyEvent($k.Code, $k.Code, $k.Ext, $k.Scan, $false); Start-Sleep -Milliseconds 30 }
  Start-Sleep -Milliseconds 40
  $rev = @($keys); [array]::Reverse($rev)
  foreach ($k in $rev) { [Rk]::KeyEvent($k.Code, $k.Code, $k.Ext, $k.Scan, $true); Start-Sleep -Milliseconds 30 }
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $line = $line.Trim()
  if ($line -eq '') { continue }
  $cmd, $rest = $line -split ' ', 2
  $args2 = @(if ($rest) { $rest -split ' ' })
  try {
    switch ($cmd) {
      'quit' { Out-Line 'OK bye'; exit 0 }
      'target' {
        $script:tpid = [int]$args2[0]
        $script:hwnd = [Rk]::FindWindow([uint32]$script:tpid)
        Out-Line ('OK ' + [Rk]::Describe($script:hwnd))
      }
      'focus' {
        $script:hwnd = [Rk]::FindWindow([uint32]$script:tpid)
        $ok = $false
        for ($i = 1; $i -le 3 -and -not $ok; $i++) {
          [void][Rk]::Focus($script:hwnd)
          Start-Sleep -Milliseconds 400
          $ok = Test-Foreground
        }
        Out-Line ('OK foreground=' + $ok + ' ' + [Rk]::Describe($script:hwnd))
      }
      'fg' { Out-Line ('OK ' + [Rk]::Describe([Rk]::Foreground())) }
      'info' { Out-Line ('OK ' + [Rk]::Describe($script:hwnd) + ' client=' + ([Rk]::Client($script:hwnd) -join ',') + ' hkl=' + [Rk]::Hkl($script:hwnd)) }
      'childhkl' { Out-Line ('OK ' + [Rk]::ChildHkls($script:hwnd)) }
      'hkl' { $m = [regex]::Match([Rk]::ChildHkls($script:hwnd), 'Chrome_RenderWidgetHostHWND:\d+:(0x[0-9A-F]+)'); Out-Line ('OK ' + $(if ($m.Success) { $m.Groups[1].Value } else { [Rk]::Hkl($script:hwnd) })) }
      'chord' {
        if (-not (Test-Foreground)) { Out-Line 'ERR not foreground'; break }
        Send-Chord @(ConvertTo-Keys $args2 $false)
        Out-Line 'OK'
      }
      'scan' {
        if (-not (Test-Foreground)) { Out-Line 'ERR not foreground'; break }
        Send-Chord @(ConvertTo-Keys $args2 $true)
        Out-Line 'OK'
      }
      'chars' {
        if (-not (Test-Foreground)) { Out-Line 'ERR not foreground'; break }
        foreach ($c in $rest.ToCharArray()) { [Rk]::Unicode($c, $false); [Rk]::Unicode($c, $true); Start-Sleep -Milliseconds 25 }
        Out-Line 'OK'
      }
      'click' {
        if (-not (Test-Foreground)) { Out-Line 'ERR not foreground'; break }
        [Rk]::Click([int]$args2[0], [int]$args2[1]); Out-Line 'OK'
      }
      'wheel' {
        if (-not (Test-Foreground)) { Out-Line 'ERR not foreground'; break }
        [Rk]::Wheel([int]$args2[1], [int]$args2[2], [int]$args2[0]); Out-Line 'OK'
      }
      'max' { [Rk]::Show($script:hwnd, 3); Start-Sleep -Milliseconds 600; Out-Line ('OK ' + [Rk]::Describe($script:hwnd)) }
      'restore' { [Rk]::Show($script:hwnd, 9); Start-Sleep -Milliseconds 600; Out-Line ('OK ' + [Rk]::Describe($script:hwnd)) }
      'size' { [Rk]::Resize($script:hwnd, [int]$args2[0], [int]$args2[1]); Start-Sleep -Milliseconds 600; Out-Line ('OK ' + [Rk]::Describe($script:hwnd)) }
      'cliptext' {
        $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($rest))
        [System.Windows.Forms.Clipboard]::SetText($text); Out-Line 'OK'
      }
      'clipimage' {
        $bmp = New-Object System.Drawing.Bitmap 64, 64
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.Clear([System.Drawing.Color]::OrangeRed)
        $g.FillEllipse([System.Drawing.Brushes]::White, 12, 12, 40, 40)
        $g.Dispose()
        [System.Windows.Forms.Clipboard]::SetImage($bmp)
        $has = [System.Windows.Forms.Clipboard]::ContainsImage()
        Out-Line ('OK image=' + $has)
      }
      'wins' { Out-Line ('OK ' + [Rk]::Windows([uint32]$args2[0])) }
      'closewin' { [Rk]::Close([IntPtr][int64]$args2[0]); Out-Line 'OK' }
      'winshot' {
        $r = [Rk]::Rect($script:hwnd)
        $w = $r[2] - $r[0]; $h = $r[3] - $r[1]
        $bmp = New-Object System.Drawing.Bitmap $w, $h
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($r[0], $r[1], 0, 0, (New-Object System.Drawing.Size $w, $h))
        $g.Dispose(); $bmp.Save($rest, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
        Out-Line 'OK'
      }
      'clipclear' { [System.Windows.Forms.Clipboard]::Clear(); Out-Line 'OK' }
      default { Out-Line ('ERR unknown ' + $cmd) }
    }
  } catch {
    Out-Line ('ERR ' + $_.Exception.Message)
  }
}
