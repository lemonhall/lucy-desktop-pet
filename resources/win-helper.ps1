param(
    [Parameter(Mandatory = $true)][string]$Action,
    [string]$Arg = "",
    [int]$Count = 1
)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class LucyWin32 {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr extra);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint uCode, uint uMapType);
    public static string[] ListWindows() {
        var list = new List<string>();
        EnumWindows((h, l) => {
            if (!IsWindowVisible(h)) return true;
            var sb = new StringBuilder(512);
            GetWindowText(h, sb, 512);
            var title = sb.ToString();
            if (title.Length == 0) return true;
            uint procId = 0;
            GetWindowThreadProcessId(h, out procId);
            var pname = "";
            try { pname = System.Diagnostics.Process.GetProcessById((int)procId).ProcessName; } catch {}
            list.Add(procId + "\t" + pname + "\t" + title);
            return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }
}
"@

function Get-Vk([string]$name) {
    $k = $name.ToLowerInvariant()
    $mods = @{
        "ctrl" = 0x11; "control" = 0x11; "shift" = 0x10; "alt" = 0x12; "win" = 0x5B
    }
    if ($mods.ContainsKey($k)) { return [int]$mods[$k] }
    $named = @{
        "enter" = 0x0D; "return" = 0x0D; "esc" = 0x1B; "escape" = 0x1B; "tab" = 0x09; "space" = 0x20;
        "backspace" = 0x08; "delete" = 0x2E; "del" = 0x2E; "insert" = 0x2D; "home" = 0x24; "end" = 0x23;
        "pageup" = 0x21; "pagedown" = 0x22; "up" = 0x26; "down" = 0x28; "left" = 0x25; "right" = 0x27;
        "play_pause" = 0xB3; "next" = 0xB0; "prev" = 0xB1; "stop" = 0xB2;
        "mute" = 0xAD; "vol_down" = 0xAE; "vol_up" = 0xAF
    }
    if ($named.ContainsKey($k)) { return [int]$named[$k] }
    if ($k -match "^f([1-9]|1[0-2])$") { return 0x70 + [int]$Matches[1] - 1 }
    if ($k.Length -eq 1) { return [int][char]::ToUpperInvariant($k[0]) }
    throw "unknown key: $name"
}

function Send-Vk([int]$vk, [int]$count = 1) {
    for ($i = 0; $i -lt $count; $i++) {
        [LucyWin32]::keybd_event([byte]$vk, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 25
        [LucyWin32]::keybd_event([byte]$vk, 0, 2, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 35
    }
}

switch ($Action.ToLowerInvariant()) {
    "active-window" {
        $h = [LucyWin32]::GetForegroundWindow()
        $sb = New-Object System.Text.StringBuilder 1024
        [void][LucyWin32]::GetWindowText($h, $sb, 1024)
        $procId = [uint32]0
        [void][LucyWin32]::GetWindowThreadProcessId($h, [ref]$procId)
        $proc = ""
        if ($procId -ne 0) { try { $proc = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch {} }
        @{ title = $sb.ToString(); pid = [int]$procId; process = $proc } | ConvertTo-Json -Compress
    }
    "list-windows" {
        $list = @()
        foreach ($line in [LucyWin32]::ListWindows()) {
            $parts = $line.Split("`t", 3)
            if ($parts.Count -ge 3) { $list += @{ pid = [int]$parts[0]; process = $parts[1]; title = $parts[2] } }
        }
        @{ windows = @($list | Select-Object -First 80) } | ConvertTo-Json -Depth 5 -Compress
    }
    "key" {
        Send-Vk (Get-Vk $Arg) $Count
        @{ ok = $true } | ConvertTo-Json -Compress
    }
    "hotkey" {
        $parts = $Arg.Split("+") | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" }
        if ($parts.Count -eq 0) { throw "empty hotkey" }
        $mods = @()
        $key = $parts[-1]
        for ($i = 0; $i -lt $parts.Count - 1; $i++) { $mods += (Get-Vk $parts[$i]) }
        foreach ($m in $mods) { [LucyWin32]::keybd_event([byte]$m, 0, 0, [UIntPtr]::Zero) }
        Start-Sleep -Milliseconds 30
        Send-Vk (Get-Vk $key) 1
        for ($i = $mods.Count - 1; $i -ge 0; $i--) { [LucyWin32]::keybd_event([byte]$mods[$i], 0, 2, [UIntPtr]::Zero) }
        @{ ok = $true } | ConvertTo-Json -Compress
    }
    default { throw "unknown action: $Action" }
}
