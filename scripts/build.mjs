/**
 * Build the renderer: the app bundle, a lazily-loaded Mermaid bundle, and the
 * stylesheet (KaTeX's CSS is imported too and its fonts are emitted beside it).
 *
 * Mermaid is split out on purpose: importing it costs seconds of start-up, and a
 * document without diagrams never needs it. The app injects `mermaid.bundle.js`
 * the first time it actually renders a ```mermaid fence.
 *
 * Output: build/renderer/{app.js, app.css, mermaid.bundle.js, fonts/*, index.html}
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'build', 'renderer')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

await build({
  entryPoints: [path.join(root, 'src', 'renderer', 'app.js')],
  outfile: path.join(outDir, 'app.js'),
  bundle: true,
  format: 'iife',
  target: ['chrome128'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  platform: 'browser',
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.eot': 'file' },
  assetNames: 'fonts/[name]-[hash]',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
})

await build({
  entryPoints: [path.join(root, 'src', 'renderer', 'mermaid-entry.js')],
  outfile: path.join(outDir, 'mermaid.bundle.js'),
  bundle: true,
  format: 'iife',
  target: ['chrome128'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
})

fs.copyFileSync(path.join(root, 'src', 'index.html'), path.join(outDir, 'index.html'))

const size = name => (fs.statSync(path.join(outDir, name)).size / 1024 / 1024).toFixed(2)
const fonts = fs.readdirSync(path.join(outDir, 'fonts')).length
console.log(`renderer built: app.js ${size('app.js')} MB, mermaid ${size('mermaid.bundle.js')} MB (lazy), `
  + `${fonts} font files`)
