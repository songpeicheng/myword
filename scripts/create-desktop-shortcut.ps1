param(
  [string]$ExePath = "",
  [string]$ShortcutName = "MyWord.lnk"
)

$ErrorActionPreference = "Stop"

if (-not $ExePath) {
  $candidates = @(
    "$env:LOCALAPPDATA\MyWord\MyWord.exe",
    "$PSScriptRoot\..\src-tauri\target\release\myword.exe",
    "$PSScriptRoot\..\src-tauri\target\x86_64-pc-windows-gnu\release\myword.exe"
  )
  foreach ($c in $candidates) {
    if (Test-Path $c) {
      $ExePath = (Resolve-Path $c).Path
      break
    }
  }
}

if (-not $ExePath -or -not (Test-Path $ExePath)) {
  Write-Error "未找到 MyWord 可执行文件，请先完成打包或通过 -ExePath 指定路径。"
  exit 1
}

$iconPath = (Resolve-Path "$PSScriptRoot\..\src-tauri\icons\icon.ico").Path
$desktopDir = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktopDir $ShortcutName

$wsh = New-Object -ComObject WScript.Shell
$shortcut = $wsh.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $ExePath
$shortcut.WorkingDirectory = Split-Path -Parent $ExePath
$shortcut.IconLocation = "$iconPath,0"
$shortcut.Description = "MyWord — 温润极简 TXT / Markdown 记事本与桌面日历"
$shortcut.Save()

Write-Output "已创建桌面快捷方式: $shortcutPath -> $ExePath"
