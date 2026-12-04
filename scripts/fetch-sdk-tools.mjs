/**
 * Fetch the Windows SDK build tools (makeappx / signtool / makepri) from NuGet.
 *
 * The MSIX pipeline needs those three executables, but installing the full Windows
 * SDK requires administrator rights. `Microsoft.Windows.SDK.BuildTools` ships the
 * same binaries as a plain NuGet package, so this script downloads it once into
 * tools/sdk and extracts the x64 tools.
 *
 * Usage: node scripts/fetch-sdk-tools.mjs [--force]
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const toolsDir = path.join(root, 'tools', 'sdk')
const cacheDir = path.join(root, 'tools', 'cache')
const force = process.argv.includes('--force')

const REQUIRED = ['makeappx.exe', 'signtool.exe']
const installed = () => REQUIRED.every(name => fs.existsSync(path.join(toolsDir, name)))

if (!force && installed()) {
  console.log(`SDK tools already present: ${toolsDir}`)
  process.exit(0)
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { 'user-agent': 'markdown-reader-build' } })
  if (!response.ok) throw new Error(`GET ${url} -> ${response.status}`)
  return response.json()
}

async function download(url, target) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`GET ${url} -> ${response.status}`)
  const buffer = Buffer.from(await response.arrayBuffer())
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, buffer)
  return buffer.length
}

/** Pick the newest stable (non-preview) version from the NuGet version list. */
function pickVersion(versions) {
  const stable = versions.filter(version => !version.includes('-'))
  if (stable.length === 0) throw new Error('No stable BuildTools version found')
  return stable.sort((left, right) => {
    const a = left.split('.').map(Number)
    const b = right.split('.').map(Number)
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
      const difference = (a[index] ?? 0) - (b[index] ?? 0)
      if (difference !== 0) return difference
    }
    return 0
  }).at(-1)
}

const index = await fetchJson('https://api.nuget.org/v3-flatcontainer/microsoft.windows.sdk.buildtools/index.json')
const version = pickVersion(index.versions)
const packageUrl = `https://api.nuget.org/v3-flatcontainer/microsoft.windows.sdk.buildtools/${version}/microsoft.windows.sdk.buildtools.${version}.nupkg`
const packagePath = path.join(cacheDir, `buildtools-${version}.nupkg`)

if (!fs.existsSync(packagePath)) {
  console.log(`Downloading BuildTools ${version}…`)
  const size = await download(packageUrl, packagePath)
  console.log(`  ${(size / 1024 / 1024).toFixed(1)} MB`)
} else {
  console.log(`Cached: ${packagePath}`)
}

const extractDir = path.join(cacheDir, `buildtools-${version}`)
fs.rmSync(extractDir, { recursive: true, force: true })
fs.mkdirSync(extractDir, { recursive: true })
// bsdtar (shipped with Windows 10+) reads the zip container a .nupkg really is.
execFileSync('tar', ['-xf', packagePath, '-C', extractDir], { stdio: 'inherit' })

const binDir = path.join(extractDir, 'bin')
const versions = fs.existsSync(binDir)
  ? fs.readdirSync(binDir).filter(name => fs.statSync(path.join(binDir, name)).isDirectory()).sort()
  : []
if (versions.length === 0) throw new Error('The package did not contain a bin/ folder')

const source = path.join(binDir, versions.at(-1), 'x64')
if (!fs.existsSync(source)) throw new Error(`Missing x64 tools in ${source}`)

fs.rmSync(toolsDir, { recursive: true, force: true })
fs.mkdirSync(toolsDir, { recursive: true })
// Copy the whole x64 folder: makeappx/signtool depend on sibling .manifest files
// for their side-by-side assemblies, so filtering by extension breaks them.
fs.cpSync(source, toolsDir, { recursive: true, force: true })

const missing = REQUIRED.filter(name => !fs.existsSync(path.join(toolsDir, name)))
if (missing.length > 0) throw new Error(`Missing tools after extraction: ${missing.join(', ')}`)
console.log(`SDK tools ready: ${toolsDir} (${versions.at(-1)})`)
