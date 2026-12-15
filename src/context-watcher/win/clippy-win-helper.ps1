# clippy-win-helper.ps1 — sensor do Clippy Companion no Windows.
# Roda como processo filho do app (Windows PowerShell 5.1, já vem no Windows 10/11).
# A cada ~2 s escreve UMA linha JSON no stdout (só para o app; nada é gravado em disco):
#   janela em primeiro plano (processo, título, classe, tela cheia, se é jogo da Steam),
#   tempo ocioso (GetLastInputInfo), estimativa de digitação e atividade do mouse,
#   mídia tocando (controles de mídia do Windows: Spotify, navegadores, players...).
#
# PRIVACIDADE: não instala hook de teclado e não lê teclas. A "digitação" é ESTIMADA:
# a cada 250 ms olhamos se houve input (GetLastInputInfo) sem o cursor se mexer.
param([int]$ParentPid = 0, [int]$IntervalMs = 2000)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class ClippyWin {
    [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public uint cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder buf, ref uint size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [StructLayout(LayoutKind.Sequential)] struct SYSTEM_POWER_STATUS { public byte ACLineStatus, BatteryFlag, BatteryLifePercent, SystemStatusFlag; public int BatteryLifeTime, BatteryFullLifeTime; }
    [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS s);

    // "percent,charging(0/1),hasBattery(0/1)"
    public static string Power() {
        SYSTEM_POWER_STATUS p;
        if (!GetSystemPowerStatus(out p)) return "";
        bool has = (p.BatteryFlag & 128) == 0 && p.BatteryFlag != 255;
        return p.BatteryLifePercent + "," + (p.ACLineStatus == 1 ? "1" : "0") + "," + (has ? "1" : "0");
    }

    // Retângulo visível da janela em primeiro plano: "x,y,w,h,ok(0/1),pid" (pixels físicos)
    public static string ForegroundRect() {
        IntPtr h = GetForegroundWindow();
        if (h == IntPtr.Zero) return "";
        RECT r;
        if (DwmGetWindowAttribute(h, 9 /* EXTENDED_FRAME_BOUNDS */, out r, Marshal.SizeOf(typeof(RECT))) != 0) {
            if (!GetWindowRect(h, out r)) return "";
        }
        StringBuilder cls = new StringBuilder(256);
        GetClassName(h, cls, cls.Capacity);
        string c = cls.ToString();
        uint pid; GetWindowThreadProcessId(h, out pid);
        int w = r.Right - r.Left, hh = r.Bottom - r.Top;
        bool ok = !IsIconic(h) && w >= 320 && hh >= 200 && c != "Progman" && c != "WorkerW" && c != "Shell_TrayWnd" && c != "Windows.UI.Core.CoreWindow";
        bool fs = false;
        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = (uint)Marshal.SizeOf(typeof(MONITORINFO));
        if (GetMonitorInfo(MonitorFromWindow(h, 2), ref mi)) {
            fs = r.Left <= mi.rcMonitor.Left && r.Top <= mi.rcMonitor.Top && r.Right >= mi.rcMonitor.Right && r.Bottom >= mi.rcMonitor.Bottom;
        }
        if (fs) ok = false;
        return r.Left + "," + r.Top + "," + w + "," + hh + "," + (ok ? "1" : "0") + "," + pid + "," + h.ToInt64();
    }

    public static uint IdleMs() {
        LASTINPUTINFO l = new LASTINPUTINFO();
        l.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
        if (!GetLastInputInfo(ref l)) return 0;
        return unchecked((uint)Environment.TickCount - l.dwTime);
    }

    public static string Cursor() {
        POINT p;
        if (!GetCursorPos(out p)) return "";
        return p.X + "," + p.Y;
    }

    // [caminho do exe, título, classe, telaCheia(0/1), pid]
    public static string[] Foreground() {
        IntPtr h = GetForegroundWindow();
        if (h == IntPtr.Zero) return null;
        StringBuilder title = new StringBuilder(512);
        GetWindowText(h, title, title.Capacity);
        StringBuilder cls = new StringBuilder(256);
        GetClassName(h, cls, cls.Capacity);
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        string exe = "";
        IntPtr ph = OpenProcess(0x1000 /* QUERY_LIMITED_INFORMATION */, false, pid);
        if (ph != IntPtr.Zero) {
            StringBuilder buf = new StringBuilder(1024);
            uint size = (uint)buf.Capacity;
            if (QueryFullProcessImageName(ph, 0, buf, ref size)) exe = buf.ToString();
            CloseHandle(ph);
        }
        bool fs = false;
        string c = cls.ToString();
        if (c != "Progman" && c != "WorkerW" && c != "Shell_TrayWnd") {
            RECT r;
            if (GetWindowRect(h, out r)) {
                MONITORINFO mi = new MONITORINFO();
                mi.cbSize = (uint)Marshal.SizeOf(typeof(MONITORINFO));
                IntPtr mon = MonitorFromWindow(h, 2 /* NEAREST */);
                if (GetMonitorInfo(mon, ref mi)) {
                    fs = r.Left <= mi.rcMonitor.Left && r.Top <= mi.rcMonitor.Top &&
                         r.Right >= mi.rcMonitor.Right && r.Bottom >= mi.rcMonitor.Bottom;
                }
            }
        }
        return new string[] { exe, title.ToString(), c, fs ? "1" : "0", pid.ToString() };
    }
}
'@

# ---------- mídia (Windows.Media.Control, via WinRT) ----------
$mediaMgr = $null
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $script:asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1
    function Await($op, [Type]$type) {
        $t = $script:asTask.MakeGenericMethod($type).Invoke($null, @($op))
        [void]$t.Wait(3000)
        return $t.Result
    }
    [void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
    [void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
    $mediaMgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
} catch { $mediaMgr = $null }

function Get-Media {
    if (-not $mediaMgr) { return $null }
    $best = $null
    foreach ($s in $mediaMgr.GetSessions()) {
        try {
            $playing = ($s.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing')
            if ($best -and -not $playing) { continue }
            $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
            $entry = [ordered]@{
                playing = $playing
                status  = $(if ($playing) { 'Playing' } else { 'Paused' })
                player  = [string]$s.SourceAppUserModelId
                title   = [string]$p.Title
                artist  = [string]$p.Artist
            }
            if (-not $best -or ($playing -and -not $best.playing)) { $best = $entry }
        } catch { }
    }
    return $best
}

# ---------- laço principal ----------
$keySamples = New-Object System.Collections.Generic.Queue[long]
$moveSamples = New-Object System.Collections.Generic.Queue[long]
$lastPos = ''
$lastRect = ''
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$nextOut = 0
$ticksPerOut = [Math]::Max(1, [int]($IntervalMs / 250))
$i = 0

while ($true) {
    $now = $sw.ElapsedMilliseconds
    $idle = [ClippyWin]::IdleMs()
    $pos = [ClippyWin]::Cursor()
    if ($idle -lt 300) {
        if ($pos -ne $lastPos) { $moveSamples.Enqueue($now) } else { $keySamples.Enqueue($now) }
    }
    $lastPos = $pos

    # geometria da janela em primeiro plano: manda só quando muda (para o Clippy sentar nela)
    $rect = [ClippyWin]::ForegroundRect()
    if ($rect -ne $lastRect) {
        $lastRect = $rect
        if ($rect) {
            $p = $rect.Split(',')
            if ([int]$p[5] -ne $ParentPid) {
                $g = [ordered]@{ t = 'geom'; g = [ordered]@{ id = $p[6]; x = [int]$p[0]; y = [int]$p[1]; w = [int]$p[2]; h = [int]$p[3]; ok = ($p[4] -eq '1') } }
                [Console]::Out.WriteLine(($g | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush()
            }
        }
    }
    while ($keySamples.Count -gt 0 -and $keySamples.Peek() -lt $now - 60000) { [void]$keySamples.Dequeue() }
    while ($moveSamples.Count -gt 0 -and $moveSamples.Peek() -lt $now - 60000) { [void]$moveSamples.Dequeue() }

    if (($i % $ticksPerOut) -eq 0) {
        if ($ParentPid -gt 0 -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { exit 0 }
        $fg = [ClippyWin]::Foreground()
        $win = $null
        if ($fg -and [int]$fg[4] -eq $ParentPid) { $fg = $null; $win = 'self' }
        if ($fg) {
            $exe = $fg[0]
            $name = [System.IO.Path]::GetFileNameWithoutExtension($exe)
            $win = [ordered]@{
                cls   = $name.ToLowerInvariant()
                name  = $fg[2].ToLowerInvariant()   # classe da janela (sem '.exe', para não confundir com jogos do Wine)
                title = $fg[1]
                fs    = ($fg[3] -eq '1')
                pid   = [int]$fg[4]
                steam = ($exe -match '\\steamapps\\common\\')
            }
        }
        $pw = [ClippyWin]::Power().Split(',')
        $battery = $null
        if ($pw.Count -eq 3 -and $pw[2] -eq '1') { $battery = [ordered]@{ percent = [int]$pw[0]; charging = ($pw[1] -eq '1') } }
        $online = $true
        try { $online = [System.Net.NetworkInformation.NetworkInterface]::GetIsNetworkAvailable() } catch { }
        $out = [ordered]@{
            t            = 'status'
            window       = $win
            battery      = $battery
            online       = $online
            idleMs       = [long]$idle
            keySamples   = $keySamples.Count   # amostras de 250 ms com input de teclado (estimado)
            moveSamples  = $moveSamples.Count
            media        = Get-Media
        }
        [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 4))
        [Console]::Out.Flush()
    }
    $i++
    Start-Sleep -Milliseconds 250
}
