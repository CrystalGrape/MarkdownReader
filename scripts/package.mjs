/**
 * Assemble the portable application folder: Electron's runtime plus our app in
 * `resources/app`, and the install / uninstall launchers beside the executable.
 *
 * Output: dist/MarkdownReader/
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronDist = path.join(root, 'node_modules', 'electron', 'dist')
const buildRenderer = path.join(root, 'build', 'renderer')
const outDir = path.join(root, 'dist', 'MarkdownReader')
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

if (!fs.existsSync(path.join(electronDist, 'electron.exe'))) {
  console.error('找不到 Electron 运行时：先运行 npm install（或 node node_modules/electron/install.js）')
  process.exit(1)
}
if (!fs.existsSync(path.join(buildRenderer, 'app.js'))) {
  console.error('找不到渲染层产物：先运行 npm run build')
  process.exit(1)
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

// Electron runtime, with our own executable name.
fs.cpSync(electronDist, outDir, { recursive: true, force: true })
const exeSource = path.join(outDir, 'electron.exe')
const exeTarget = path.join(outDir, 'MarkdownReader.exe')
fs.renameSync(exeSource, exeTarget)
fs.rmSync(path.join(outDir, 'resources', 'default_app.asar'), { force: true })

// Application payload.
const appDir = path.join(outDir, 'resources', 'app')
fs.mkdirSync(appDir, { recursive: true })
for (const file of ['main.cjs', 'preload.cjs']) {
  fs.copyFileSync(path.join(root, 'electron', file), path.join(appDir, file))
}
fs.cpSync(buildRenderer, path.join(appDir, 'renderer'), { recursive: true, force: true })
// Only the app icons ship with the program; the MSIX tile set is package-only.
fs.mkdirSync(path.join(appDir, 'assets'), { recursive: true })
for (const name of ['markdown-reader.png', 'markdown-reader.ico']) {
  fs.copyFileSync(path.join(root, 'assets', name), path.join(appDir, 'assets', name))
}
if (fs.existsSync(path.join(root, 'sample'))) {
  fs.cpSync(path.join(root, 'sample'), path.join(appDir, 'sample'), { recursive: true, force: true })
}

fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
  name: 'markdown-reader',
  productName: packageJson.productName,
  version: packageJson.version,
  description: packageJson.description,
  author: '本地应用',
  type: 'module',
  main: 'main.cjs',
}, null, 2) + '\n', 'utf8')

// Installers: PowerShell scripts plus double-clickable launchers. Windows
// PowerShell 5.1 reads a BOM-less script as ANSI, which garbles Chinese, so each
// script is written with a UTF-8 BOM.
const writeScript = (name, content) => {
  fs.writeFileSync(path.join(outDir, name), Buffer.concat([
    Buffer.from([0xEF, 0xBB, 0xBF]),
    Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'),
  ]))
}
for (const script of ['install.ps1', 'uninstall.ps1']) {
  writeScript(script, fs.readFileSync(path.join(root, 'installer', script)))
}

const cmd = lines => lines.join('\r\n') + '\r\n'
const launcher = (script, title) => cmd([
  '@echo off',
  `title ${title}`,
  'chcp 65001 >nul',
  'cd /d "%~dp0"',
  `powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0${script}"`,
  'if errorlevel 1 pause',
])

fs.writeFileSync(path.join(outDir, '安装到本用户.cmd'), launcher('install.ps1', 'Markdown Viewer Setup'), 'ascii')
fs.writeFileSync(path.join(outDir, '卸载.cmd'), launcher('uninstall.ps1', 'Markdown Viewer Uninstall'), 'ascii')
fs.copyFileSync(path.join(root, 'README.md'), path.join(outDir, '使用说明.md'))

// Stamp the executable with our icon and product strings when rcedit is present.
const rcedit = path.join(root, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe')
if (fs.existsSync(rcedit)) {
  try {
    execFileSync(rcedit, [
      exeTarget,
      '--set-icon', path.join(root, 'assets', 'markdown-reader.ico'),
      '--set-file-version', packageJson.version,
      '--set-product-version', packageJson.version,
      '--set-version-string', 'ProductName', packageJson.productName,
      '--set-version-string', 'FileDescription', packageJson.productName,
      '--set-version-string', 'CompanyName', '本地应用',
      '--set-version-string', 'OriginalFilename', 'MarkdownReader.exe',
    ], { stdio: 'inherit' })
    console.log('可执行文件图标已写入')
  } catch (error) {
    console.warn(`写入可执行文件图标失败（不影响使用）：${error.message}`)
  }
} else {
  console.warn('未安装 rcedit，跳过可执行文件图标（菜单图标仍使用 .ico）')
}

const size = (() => {
  let total = 0
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name)
      if (entry.isDirectory()) walk(full)
      else total += fs.statSync(full).size
    }
  }
  walk(outDir)
  return total
})()

console.log(`打包完成：${outDir}`)
console.log(`可执行文件：${exeTarget}`)
console.log(`体积：${(size / 1024 / 1024).toFixed(0)} MB`)
