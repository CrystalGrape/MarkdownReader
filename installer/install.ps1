<#
  Markdown 阅读器 —— 安装脚本（当前用户，无需管理员）

  做四件事：
    1. 把程序复制到 %LOCALAPPDATA%\Programs\MarkdownReader
    2. 在 .md / .markdown 的右键菜单里加「用 Markdown 阅读器打开」
    3. 注册到文件的「打开方式」列表
    4. 写入「设置 → 应用」里的卸载项

  可选把 .md / .markdown 设为默认打开程序（询问，默认否）。

  用法：
    powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1
    powershell ... -File install.ps1 -Mode menu -Quiet        # 静默：只加右键菜单
    powershell ... -File install.ps1 -Mode default -Quiet     # 静默：同时设为默认
    powershell ... -File install.ps1 -TargetRoot D:\test\app  # 测试用：换安装位置
#>
[CmdletBinding()]
param(
  [string]$TargetRoot = (Join-Path $env:LOCALAPPDATA 'Programs\MarkdownReader'),
  [ValidateSet('ask', 'menu', 'default', 'cancel')][string]$Mode = 'ask',
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$ProductName = 'Markdown 阅读器'
$ExeName = 'MarkdownReader.exe'
$ProgId = 'MarkdownReader.md'
$SourceDir = $PSScriptRoot
$TargetExe = Join-Path $TargetRoot $ExeName

function Write-Step([string]$Text) { Write-Host "`n[步骤] $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "       完成：$Text" -ForegroundColor Green }
function Write-Info([string]$Text) { Write-Host "       $Text" -ForegroundColor Gray }
function Write-Warn([string]$Text) { Write-Host "       注意：$Text" -ForegroundColor Yellow }

# ── 注册表（用 .NET API，避免 reg.exe 命令行丢引号的坑）──────────────────────

function Resolve-RegKey([string]$Path) {
  $parts = $Path -split '\\', 2
  $root = switch ($parts[0]) {
    'HKCU' { [Microsoft.Win32.Registry]::CurrentUser }
    'HKLM' { [Microsoft.Win32.Registry]::LocalMachine }
    default { throw "不支持的注册表根：$($parts[0])" }
  }
  return @{ Root = $root; SubKey = $parts[1] }
}

function Set-RegValue([string]$Path, [string]$Name, [string]$Value) {
  $info = Resolve-RegKey $Path
  $key = $info.Root.CreateSubKey($info.SubKey)
  if ($null -eq $key) { throw "无法创建注册表项：$Path" }
  try {
    $key.SetValue($Name, $Value, [Microsoft.Win32.RegistryValueKind]::String)
  } finally {
    $key.Dispose()
  }
}

function Set-RegEmpty([string]$Path, [string]$Name) {
  $info = Resolve-RegKey $Path
  $key = $info.Root.CreateSubKey($info.SubKey)
  if ($null -eq $key) { throw "无法创建注册表项：$Path" }
  try {
    $key.SetValue($Name, [byte[]]@(), [Microsoft.Win32.RegistryValueKind]::None)
  } finally {
    $key.Dispose()
  }
}

function Update-Shell {
  try {
    Add-Type -Namespace MarkdownReader -Name Shell -MemberDefinition @'
[DllImport("shell32.dll")] public static extern void SHChangeNotify(int eventId, uint flags, System.IntPtr item1, System.IntPtr item2);
'@ -ErrorAction Stop
    [MarkdownReader.Shell]::SHChangeNotify(0x08000000, 0x1000, [System.IntPtr]::Zero, [System.IntPtr]::Zero)
  } catch {
    Write-Info '资源管理器菜单可能要到下次登录才刷新'
  }
}

function Get-FolderSizeKb([string]$Path) {
  try {
    $bytes = (Get-ChildItem -LiteralPath $Path -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
    if ($null -eq $bytes) { return 0 }
    return [int]($bytes / 1KB)
  } catch {
    return 0
  }
}

Write-Host "`n$ProductName 安装程序" -ForegroundColor White
Write-Host "安装位置：$TargetRoot" -ForegroundColor Gray

if (-not (Test-Path -LiteralPath (Join-Path $SourceDir $ExeName))) {
  throw "安装包里找不到 $ExeName。请把整个 dist\MarkdownReader 目录一起复制后再运行。"
}

# ── 选择是否设为默认程序 ─────────────────────────────────────────────────────
$claimDefault = $false
if (-not $Quiet -and $Mode -eq 'ask') {
  Write-Host ''
  Write-Host '是否同时把 .md / .markdown 设为默认打开程序？' -ForegroundColor White
  Write-Host '  [1] 只加右键菜单（推荐，不影响现在的默认程序）'
  Write-Host '  [2] 同时设为默认打开程序（会取消当前关联，例如 VS Code）'
  Write-Host '  [3] 取消安装'
  $choice = Read-Host '请选择，直接回车 = 1'
  switch ($choice.Trim()) {
    '2' { $claimDefault = $true }
    '3' { Write-Host '已取消，未做任何改动。' -ForegroundColor Yellow; exit 1 }
    default { $claimDefault = $false }
  }
} elseif ($Mode -eq 'cancel') {
  Write-Host '已取消，未做任何改动。' -ForegroundColor Yellow
  exit 1
} elseif ($Mode -eq 'default') {
  $claimDefault = $true
}

# ── 复制程序文件 ─────────────────────────────────────────────────────────────
Write-Step '复制程序文件'
if ([System.IO.Path]::GetFullPath($SourceDir).TrimEnd('\') -eq [System.IO.Path]::GetFullPath($TargetRoot).TrimEnd('\')) {
  Write-Info '已在该位置，跳过复制'
} else {
  $running = Get-Process -Name 'MarkdownReader' -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($TargetRoot, 'OrdinalIgnoreCase') }
  if ($running) {
    Write-Info '关闭正在运行的旧版本…'
    $running | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 400
  }

  if (Test-Path -LiteralPath $TargetRoot) {
    Write-Info '清理旧的安装目录…'
    Remove-Item -LiteralPath $TargetRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
  New-Item -ItemType Directory -Path $TargetRoot -Force | Out-Null

  Write-Info '正在复制约 365 MB 文件，通常需要几秒到一分钟…'
  $robocopy = Join-Path $env:SystemRoot 'System32\robocopy.exe'
  & $robocopy $SourceDir $TargetRoot /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP /XD (Join-Path $SourceDir '.git') | Out-Null
  $code = $LASTEXITCODE
  if ($code -ge 8) { throw "复制文件失败（robocopy 退出码 $code）。请确认磁盘空间与目标目录权限。" }
  Write-Ok "$TargetRoot"
}

if (-not (Test-Path -LiteralPath $TargetExe)) { throw "复制后找不到 $TargetExe" }

# ── 注册右键菜单与「打开方式」 ───────────────────────────────────────────────
Write-Step '注册右键菜单与「打开方式」'
$iconPath = "$TargetRoot\resources\app\assets\markdown-reader.ico"
if (-not (Test-Path -LiteralPath $iconPath)) {
  throw "缺少图标文件：$iconPath（安装包不完整）"
}
$icon = "`"$iconPath`",0"
$command = "`"$TargetExe`" `"%1`""

$appKey = 'HKCU\Software\Classes\Applications\MarkdownReader.exe'
Set-RegValue $appKey '' $ProductName
Set-RegValue $appKey 'FriendlyAppName' $ProductName
Set-RegValue $appKey 'DefaultIcon' $icon
Set-RegValue "$appKey\shell\open\command" '' $command
foreach ($extension in '.md', '.markdown') {
  Set-RegValue "$appKey\SupportedTypes\$extension" '' ''
}

$progKey = "HKCU\Software\Classes\$ProgId"
Set-RegValue $progKey '' 'Markdown 文档'
Set-RegValue $progKey 'FriendlyTypeName' 'Markdown 文档'
Set-RegValue "$progKey\DefaultIcon" '' $icon
Set-RegValue "$progKey\shell\open\command" '' $command

foreach ($extension in '.md', '.markdown') {
  Set-RegEmpty "HKCU\Software\Classes\$extension\OpenWithProgids" $ProgId

  $verbKey = "HKCU\Software\Classes\SystemFileAssociations\$extension\shell\MarkdownReader"
  Set-RegValue $verbKey '' '用 Markdown 阅读器打开'
  Set-RegValue $verbKey 'MUIVerb' '用 Markdown 阅读器打开'
  Set-RegValue $verbKey 'Icon' $icon
  Set-RegValue "$verbKey\command" '' $command
}
Write-Ok '右键菜单与「打开方式」已注册'

# ── 卸载项 ───────────────────────────────────────────────────────────────────
Write-Step '写入卸载项'
$uninstallKey = 'HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\MarkdownReader'
Set-RegValue $uninstallKey '' $ProductName
Set-RegValue $uninstallKey 'DisplayName' $ProductName
Set-RegValue $uninstallKey 'DisplayVersion' '1.0.0'
Set-RegValue $uninstallKey 'DisplayIcon' $icon
Set-RegValue $uninstallKey 'InstallLocation' $TargetRoot
Set-RegValue $uninstallKey 'Publisher' '本地应用'
Set-RegValue $uninstallKey 'UninstallString' "`"$TargetRoot\卸载.cmd`""
Set-RegValue $uninstallKey 'NoModify' '1'
Set-RegValue $uninstallKey 'NoRepair' '1'
Set-RegValue $uninstallKey 'EstimatedSize' ([string](Get-FolderSizeKb $TargetRoot))
Write-Ok '设置 → 应用 中可见「Markdown 阅读器」'

# ── 可选：接管 .md 默认程序 ─────────────────────────────────────────────────
if ($claimDefault) {
  Write-Step '把 .md / .markdown 设为默认打开程序'
  foreach ($extension in '.md', '.markdown') {
    # Windows 11 24H2+ keeps UserChoiceLatest next to the older UserChoice; both
    # have to go, otherwise the previous (or a dangling) association keeps winning.
    foreach ($choiceName in 'UserChoice', 'UserChoiceLatest') {
      try {
        $choiceKey = Resolve-RegKey "HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$extension"
        $choiceKey.Root.DeleteSubKeyTree("$($choiceKey.SubKey)\$choiceName", $false)
      } catch {
        # 没有这个记录就说明没有被锁定，继续。
      }
    }
    Set-RegValue "HKCU\Software\Classes\$extension" '' $ProgId
    Set-RegValue "HKCU\Software\Classes\$extension" 'Content Type' 'text/markdown'
  }
  Write-Ok '已写入默认关联'
  Write-Warn 'Windows 可能仍会弹一次「选择打开方式」，选一次本程序即可；之后可在「设置 → 默认应用」里改回。'
}

Update-Shell

Write-Host "`n安装完成。" -ForegroundColor Green
Write-Host "  程序位置：$TargetExe" -ForegroundColor Gray
Write-Host "  使用方式：在 .md 文件上右键 →「用 Markdown 阅读器打开」（Windows 11 在「显示更多选项」里）" -ForegroundColor Gray
Write-Host "  卸载方式：设置 → 应用 → Markdown 阅读器，或双击安装目录里的「卸载.cmd」" -ForegroundColor Gray

if (-not $Quiet) {
  $launch = Read-Host "`n现在打开查看器？(y/N)"
  if ($launch -match '^(y|yes)$') { Start-Process -FilePath $TargetExe }
}
exit 0
