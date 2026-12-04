<#
  Markdown 阅读器 —— 卸载脚本

  删除本程序写入的全部注册项（只删自己的），并删除安装目录。
  不需要管理员权限。

  用法：
    powershell -NoProfile -ExecutionPolicy Bypass -File uninstall.ps1
    powershell ... -File uninstall.ps1 -Quiet
    powershell ... -File uninstall.ps1 -TargetRoot D:\test\app   # 测试用
#>
[CmdletBinding()]
param(
  [string]$TargetRoot = '',
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$ProductName = 'Markdown 阅读器'
$ProgId = 'MarkdownReader.md'

# $PSScriptRoot is not reliable inside a parameter default, so resolve it here.
if ([string]::IsNullOrWhiteSpace($TargetRoot)) { $TargetRoot = $PSScriptRoot }
if ([string]::IsNullOrWhiteSpace($TargetRoot)) { throw '无法确定程序目录，请用 -TargetRoot 指定。' }

function Resolve-RegKey([string]$Path) {
  $parts = $Path -split '\\', 2
  $root = switch ($parts[0]) {
    'HKCU' { [Microsoft.Win32.Registry]::CurrentUser }
    'HKLM' { [Microsoft.Win32.Registry]::LocalMachine }
    default { throw "不支持的注册表根：$($parts[0])" }
  }
  return @{ Root = $root; SubKey = $parts[1] }
}

function Get-RegValue([string]$Path, [string]$Name) {
  try {
    $info = Resolve-RegKey $Path
    $key = $info.Root.OpenSubKey($info.SubKey, $false)
    if ($null -eq $key) { return $null }
    try {
      return $key.GetValue($Name, $null)
    } finally {
      $key.Dispose()
    }
  } catch {
    return $null
  }
}

function Remove-RegValue([string]$Path, [string]$Name) {
  try {
    $info = Resolve-RegKey $Path
    $key = $info.Root.OpenSubKey($info.SubKey, $true)
    if ($null -eq $key) { return }
    try {
      $key.DeleteValue($Name, $false)
    } finally {
      $key.Dispose()
    }
  } catch {
    # 值本来就不在：卸载继续。
  }
}

function Remove-RegTree([string]$Path) {
  try {
    $info = Resolve-RegKey $Path
    $info.Root.DeleteSubKeyTree($info.SubKey, $false)
  } catch {
    # 项本来就不在：卸载继续。
  }
}

function Update-Shell {
  try {
    Add-Type -Namespace MarkdownReader -Name Shell -MemberDefinition @'
[DllImport("shell32.dll")] public static extern void SHChangeNotify(int eventId, uint flags, System.IntPtr item1, System.IntPtr item2);
'@ -ErrorAction Stop
    [MarkdownReader.Shell]::SHChangeNotify(0x08000000, 0x1000, [System.IntPtr]::Zero, [System.IntPtr]::Zero)
  } catch {
    # 只是菜单刷新延迟，不影响卸载结果。
  }
}

Write-Host "`n$ProductName 卸载程序" -ForegroundColor White
Write-Host "程序目录：$TargetRoot" -ForegroundColor Gray

if (-not $Quiet) {
  $answer = Read-Host '确认卸载？会删除右键菜单、「打开方式」和程序文件，文档不受影响 (y/N)'
  if ($answer -notmatch '^(y|yes)$') { Write-Host '已取消。' -ForegroundColor Yellow; exit 1 }
}

Write-Host "`n[步骤] 删除右键菜单与「打开方式」" -ForegroundColor Cyan
foreach ($extension in '.md', '.markdown') {
  Remove-RegTree "HKCU\Software\Classes\SystemFileAssociations\$extension\shell\MarkdownReader"
  Remove-RegValue "HKCU\Software\Classes\$extension\OpenWithProgids" $ProgId

  # 只有默认值确实指向本程序时才清掉，别的程序设的默认一概不动。
  $current = Get-RegValue "HKCU\Software\Classes\$extension" ''
  if ($current -eq $ProgId) {
    Remove-RegValue "HKCU\Software\Classes\$extension" ''
    # 同时清掉 Explorer 的 UserChoice / UserChoiceLatest，避免卸载后仍指向本程序。
    foreach ($choiceName in 'UserChoice', 'UserChoiceLatest') {
      Remove-RegTree "HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$extension\$choiceName"
    }
  }
}
Remove-RegTree 'HKCU\Software\Classes\Applications\MarkdownReader.exe'
Remove-RegTree "HKCU\Software\Classes\$ProgId"
Write-Host '       完成' -ForegroundColor Green

Write-Host "`n[步骤] 删除卸载项" -ForegroundColor Cyan
Remove-RegTree 'HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\MarkdownReader'
Write-Host '       完成' -ForegroundColor Green

Update-Shell

Write-Host "`n[步骤] 删除程序文件" -ForegroundColor Cyan
$running = Get-Process -Name 'MarkdownReader' -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -and $_.Path.StartsWith($TargetRoot, 'OrdinalIgnoreCase') }
if ($running) {
  Write-Host '       关闭正在运行的查看器…' -ForegroundColor Gray
  $running | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 600
}

$resolvedTarget = [System.IO.Path]::GetFullPath($TargetRoot).TrimEnd('\')
$scriptLocation = [System.IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')

if (-not (Test-Path -LiteralPath $resolvedTarget)) {
  Write-Host '       目录已不存在' -ForegroundColor Gray
} elseif ($scriptLocation -ne $resolvedTarget) {
  # 从别处卸载（例如测试或手工指定目录）：直接删。
  Remove-Item -LiteralPath $resolvedTarget -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host '       完成' -ForegroundColor Green
} else {
  # 本脚本就住在要删的目录里：交给一个独立的 cmd 等进程退出后再删。
  $helper = Join-Path $env:TEMP ("mdv-uninstall-" + [guid]::NewGuid().ToString('N') + '.cmd')
  $lines = @(
    '@echo off',
    'ping -n 3 127.0.0.1 >nul',
    ('rmdir /s /q "' + $resolvedTarget + '"'),
    'del "%~f0" >nul 2>&1'
  )
  Set-Content -LiteralPath $helper -Value $lines -Encoding ASCII
  Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\cmd.exe') -ArgumentList '/c', ('"' + $helper + '"') -WindowStyle Hidden
  Write-Host '       目录将在几秒内删除' -ForegroundColor Green
}

Write-Host "`n卸载完成。你用它打开过的文档没有任何改动。" -ForegroundColor Green
if (-not $Quiet) { Read-Host '按回车关闭' | Out-Null }
exit 0
