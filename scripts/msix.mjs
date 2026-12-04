/**
 * Build a Microsoft Store (MSIX) package.
 *
 * Steps: assemble the layout (runtime + our app + tile assets), write
 * AppxManifest.xml, pack with makeappx, then optionally sign with a self-signed
 * certificate so the package can be installed on this machine for testing.
 *
 * Identity defaults are placeholders. When the app is reserved in Partner Center,
 * copy `msix.config.example.json` to `msix.config.json` and fill in the three
 * values from Product identity; they are written into the manifest verbatim.
 *
 * Usage:
 *   node scripts/msix.mjs                    # unsigned + self-signed
 *   node scripts/msix.mjs --unsigned-only    # only the Store submission package
 *   node scripts/msix.mjs --install          # sign, trust the test certificate, install
 *   node scripts/msix.mjs --uninstall
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const distDir = path.join(root, 'dist', 'MarkdownReader')
const outDir = path.join(root, 'build', 'msix')
const layoutDir = path.join(outDir, 'layout')
const toolsDir = path.join(root, 'tools', 'sdk')
const configPath = path.join(root, 'msix.config.json')

const args = process.argv.slice(2)
const flag = name => args.includes(name)
const optionValue = name => {
  const prefix = `${name}=`
  const found = args.find(argument => argument.startsWith(prefix))
  return found === undefined ? undefined : found.slice(prefix.length)
}

const defaults = {
  identityName: 'MarkdownReader.Local',
  publisher: 'CN=Markdown Reader (Local)',
  publisherDisplayName: '本地应用',
  displayName: packageJson.productName ?? 'Markdown 阅读器',
  description: '轻量的 Markdown 阅读器：目录导航、Mermaid 图表、数学公式与代码高亮。',
  architecture: 'x64',
  certificatePassword: 'markdown-reader',
}
const config = fs.existsSync(configPath)
  ? { ...defaults, ...JSON.parse(fs.readFileSync(configPath, 'utf8')) }
  : defaults

const overrides = {
  identityName: optionValue('--identity-name'),
  publisher: optionValue('--publisher'),
  publisherDisplayName: optionValue('--publisher-display-name'),
  displayName: optionValue('--display-name'),
}
for (const [key, value] of Object.entries(overrides)) {
  if (value !== undefined) config[key] = value
}

/** Four-part package version, as MSIX requires. */
function packageVersion(version) {
  const parts = String(version).split('.').map(Number)
  while (parts.length < 4) parts.push(0)
  return parts.slice(0, 4).map(value => (Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0)).join('.')
}

const version = packageVersion(packageJson.version)
const baseName = `MarkdownReader_${version}_${config.architecture}`
const unsignedPath = path.join(outDir, `${baseName}.msix`)
const signedPath = path.join(outDir, `${baseName}_test-signed.msix`)

const tool = name => {
  const target = path.join(toolsDir, name)
  if (!fs.existsSync(target)) {
    throw new Error(`缺少 ${name}：先运行 node scripts/fetch-sdk-tools.mjs`)
  }
  return target
}

const xmlEscape = value => String(value)
  .replace(/&/gu, '&amp;')
  .replace(/</gu, '&lt;')
  .replace(/>/gu, '&gt;')
  .replace(/"/gu, '&quot;')

/** The package manifest. Desktop apps use the full-trust entry point plus
 *  `runFullTrust`; file associations replace the per-user registry writes. */
function manifest() {
  return `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">

  <Identity Name="${xmlEscape(config.identityName)}"
            Publisher="${xmlEscape(config.publisher)}"
            Version="${version}"
            ProcessorArchitecture="${xmlEscape(config.architecture)}" />

  <Properties>
    <DisplayName>${xmlEscape(config.displayName)}</DisplayName>
    <PublisherDisplayName>${xmlEscape(config.publisherDisplayName)}</PublisherDisplayName>
    <Description>${xmlEscape(config.description)}</Description>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>

  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>

  <Resources>
    <Resource Language="zh-CN" />
    <Resource Language="en-US" />
  </Resources>

  <Applications>
    <Application Id="App" Executable="MarkdownReader.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="${xmlEscape(config.displayName)}"
        Description="${xmlEscape(config.description)}"
        BackgroundColor="transparent"
        Square150x150Logo="Assets\\Square150x150Logo.png"
        Square44x44Logo="Assets\\Square44x44Logo.png">
        <uap:DefaultTile
          Wide310x150Logo="Assets\\Wide310x150Logo.png"
          Square310x310Logo="Assets\\Square310x310Logo.png"
          ShortName="${xmlEscape(config.displayName)}" />
        <uap:SplashScreen Image="Assets\\SplashScreen.png" BackgroundColor="#4F46E5" />
      </uap:VisualElements>
      <Extensions>
        <uap:Extension Category="windows.fileTypeAssociation">
          <uap:FileTypeAssociation Name="markdown">
            <uap:DisplayName>Markdown 文档</uap:DisplayName>
            <uap:Logo>Assets\\Square44x44Logo.png</uap:Logo>
            <uap:SupportedFileTypes>
              <uap:FileType>.md</uap:FileType>
              <uap:FileType>.markdown</uap:FileType>
              <uap:FileType>.mdown</uap:FileType>
              <uap:FileType>.mkd</uap:FileType>
            </uap:SupportedFileTypes>
          </uap:FileTypeAssociation>
        </uap:Extension>
      </Extensions>
    </Application>
  </Applications>

  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
`
}

/** Files that belong to the portable/Storefront install flow, not inside the package. */
const EXCLUDED = new Set([
  'install.ps1',
  'uninstall.ps1',
  '安装到本用户.cmd',
  '卸载.cmd',
  '使用说明.md',
])

function buildLayout() {
  if (!fs.existsSync(path.join(distDir, 'MarkdownReader.exe'))) {
    throw new Error('找不到 dist/MarkdownReader：先运行 npm run package')
  }
  fs.rmSync(layoutDir, { recursive: true, force: true })
  fs.mkdirSync(layoutDir, { recursive: true })

  for (const entry of fs.readdirSync(distDir, { withFileTypes: true })) {
    if (EXCLUDED.has(entry.name)) continue
    const source = path.join(distDir, entry.name)
    const target = path.join(layoutDir, entry.name)
    if (entry.isDirectory()) fs.cpSync(source, target, { recursive: true })
    else fs.copyFileSync(source, target)
  }

  fs.cpSync(path.join(root, 'assets', 'msix'), path.join(layoutDir, 'Assets'), { recursive: true })
  fs.writeFileSync(path.join(layoutDir, 'AppxManifest.xml'), manifest(), 'utf8')
  console.log(`layout ready: ${layoutDir}`)
}

function pack() {
  const makeappx = tool('makeappx.exe')
  fs.rmSync(unsignedPath, { force: true })
  console.log('packing…')
  execFileSync(makeappx, ['pack', '/d', layoutDir, '/p', unsignedPath, '/o'], { stdio: 'inherit' })
  const size = fs.statSync(unsignedPath).size
  console.log(`unsigned: ${unsignedPath} (${(size / 1024 / 1024).toFixed(1)} MB)`)
}

/** Create (or reuse) a self-signed code-signing certificate whose subject matches
 *  the manifest Publisher — MSIX requires the two to match. */
function ensureCertificate() {
  const pfxPath = path.join(outDir, 'test-cert.pfx')
  const cerPath = path.join(outDir, 'test-cert.cer')
  if (fs.existsSync(pfxPath) && fs.existsSync(cerPath)) return { pfxPath, cerPath }

  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$subject = ${JSON.stringify(config.publisher)}`,
    '$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $subject -KeyUsage DigitalSignature -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddYears(3) -TextExtension @(\'2.5.29.37={text}1.3.6.1.5.5.7.3.3\')',
    `$password = ConvertTo-SecureString ${JSON.stringify(config.certificatePassword)} -AsPlainText -Force`,
    `Export-PfxCertificate -Cert $cert -FilePath ${JSON.stringify(pfxPath)} -Password $password | Out-Null`,
    `Export-Certificate -Cert $cert -FilePath ${JSON.stringify(cerPath)} | Out-Null`,
  ].join('\n')
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { stdio: 'inherit' })
  if (!fs.existsSync(pfxPath)) throw new Error('Failed to create the test certificate')
  console.log(`certificate: ${pfxPath}`)
  return { pfxPath, cerPath }
}

function sign() {
  const { pfxPath } = ensureCertificate()
  fs.rmSync(signedPath, { force: true })
  fs.copyFileSync(unsignedPath, signedPath)
  console.log('signing…')
  execFileSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(root, 'scripts', 'sign-appx.ps1'),
    '-Package', signedPath,
    '-Pfx', pfxPath,
    '-Password', config.certificatePassword,
  ], { stdio: 'inherit' })
  console.log(`signed: ${signedPath}`)
  return signedPath
}

function trustCertificate(cerPath) {
  // AppX deployment validates the chain in the machine context, so a per-user
  // store is not enough; this needs an administrator (the helper script asks).
  const result = spawnSync('certutil.exe', ['-addstore', 'TrustedPeople', cerPath], { encoding: 'utf8', windowsHide: true })
  if (result.status === 0) {
    console.log('certificate trusted (machine TrustedPeople)')
    return true
  }
  console.warn('跳过证书信任：需要管理员权限')
  console.warn('  手动安装：右键以管理员运行 scripts/install-test-msix.ps1，或双击 build/msix/安装测试包.cmd')
  return false
}

function install(signed) {
  const script = `
$ErrorActionPreference = 'Stop'
Add-AppxPackage -Path ${JSON.stringify(signed)}
$package = Get-AppxPackage -Name '${config.identityName}' | Select-Object -First 1
if ($null -eq $package) { throw 'Package was not registered' }
Write-Output ("installed: " + $package.PackageFullName)
Write-Output ("family:    " + $package.PackageFamilyName)
`
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { stdio: 'inherit' })
  } catch {
    console.error('安装失败。最常见的原因是测试证书还没有被机器信任（需要管理员）。')
    console.error('请运行：scripts/install-test-msix.ps1 -Package "' + signed + '" -Certificate "' + path.join(outDir, 'test-cert.cer') + '"')
    process.exitCode = 1
  }
}

/** Write the one-click helper that trusts the certificate elevated and installs. */
function writeInstallHelper() {
  const ps = fs.readFileSync(path.join(root, 'scripts', 'install-test-msix.ps1'))
  const target = path.join(outDir, 'install-test-msix.ps1')
  fs.writeFileSync(target, Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), ps]))
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    `powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-test-msix.ps1" -Package "%~dp0${path.basename(signedPath)}" -Certificate "%~dp0test-cert.cer"`,
    'if errorlevel 1 pause',
  ]
  fs.writeFileSync(path.join(outDir, '安装测试包.cmd'), lines.join('\r\n') + '\r\n', 'ascii')
}

function uninstall() {
  const script = `
$ErrorActionPreference = 'Stop'
$package = Get-AppxPackage | Where-Object { $_.Name -eq '${config.identityName}' } | Select-Object -First 1
if ($null -eq $package) { Write-Output 'not installed'; exit 0 }
Remove-AppxPackage -Package $package.PackageFullName
Write-Output ("removed: " + $package.PackageFullName)
`
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { stdio: 'inherit' })
}

if (flag('--uninstall')) {
  uninstall()
  process.exit(0)
}

buildLayout()
pack()
if (!flag('--unsigned-only')) {
  const signed = sign()
  writeInstallHelper()
  if (flag('--install')) {
    trustCertificate(path.join(outDir, 'test-cert.cer'))
    install(signed)
  }
}
console.log('\ndone:')
console.log(`  unsigned (submit to Partner Center): ${unsignedPath}`)
if (!flag('--unsigned-only')) console.log(`  test-signed (install locally):       ${signedPath}`)
console.log(`  identity: ${config.identityName}  publisher: ${config.publisher}`)
