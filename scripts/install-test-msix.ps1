<#
  Install the test-signed MSIX package on this machine.

  A self-signed package is only accepted once its certificate is trusted by the
  machine, which AppX deployment requires and which needs an administrator. This
  script re-launches itself elevated, puts the certificate in TrustedPeople, then
  installs the package.

  Usage:
    powershell -NoProfile -ExecutionPolicy Bypass -File install-test-msix.ps1 -Package x.msix -Certificate cert.cer
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Package,
  [Parameter(Mandatory)][string]$Certificate
)

$ErrorActionPreference = 'Stop'
$packagePath = (Resolve-Path -LiteralPath $Package).Path
$certificatePath = (Resolve-Path -LiteralPath $Certificate).Path

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
  Write-Host '需要管理员权限来信任测试证书，正在请求提权…' -ForegroundColor Yellow
  $arguments = @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass',
    '-File', "`"$PSCommandPath`"",
    '-Package', "`"$packagePath`"",
    '-Certificate', "`"$certificatePath`""
  )
  Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs -Wait
  exit 0
}

Write-Host '[1/2] 信任测试证书（仅本机）' -ForegroundColor Cyan
& certutil.exe -addstore TrustedPeople $certificatePath | Out-Null
if ($LASTEXITCODE -ne 0) { throw '证书导入失败' }
Write-Host '      完成' -ForegroundColor Green

Write-Host '[2/2] 安装应用包' -ForegroundColor Cyan
Add-AppxPackage -Path $packagePath
$package = Get-AppxPackage -Name 'MarkdownReader.Local' | Select-Object -First 1
if ($null -eq $package) { throw '安装后没有找到应用包' }
Write-Host ("      完成：" + $package.PackageFullName) -ForegroundColor Green

Write-Host "`n安装完成。开始菜单里搜索「Markdown 阅读器」即可启动。" -ForegroundColor Green
Write-Host '卸载：设置 → 应用 → Markdown 阅读器。' -ForegroundColor Gray
if ($Host.Name -eq 'ConsoleHost') { Read-Host '按回车关闭' | Out-Null }
