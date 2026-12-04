/**
 * Electron main process: window, file access, the mdview:// protocol used for
 * local images, and the install / uninstall entry points.
 *
 * CommonJS on purpose: Electron's own module only behaves predictably under
 * `require`, and the shell-integration module stays ESM and is imported on demand.
 */
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, shell, nativeImage } = require('electron')
const path = require('node:path')
const fs = require('node:fs')

const here = __dirname
/** Project root in development, the app folder once packaged. */
const appDir = app.isPackaged ? here : path.join(here, '..')
const rendererDir = app.isPackaged ? path.join(appDir, 'renderer') : path.join(appDir, 'build', 'renderer')
const asset = name => path.join(appDir, 'assets', name)

const MARKDOWN_EXTENSIONS = /\.(?:md|markdown|mdown|mkd)$/iu
const MAX_FILE_BYTES = 32 * 1024 * 1024
const PRODUCT_NAME = 'Markdown 阅读器'
const TITLEBAR_HEIGHT = 46

/** Mica needs Windows 11 (build 22621+); older systems keep a solid background. */
const systemBuild = Number((process.getSystemVersion?.() ?? '10.0.0').split('.')[2] ?? 0)
const supportsMica = process.platform === 'win32' && systemBuild >= 22621

/** Content types the mdview:// protocol can serve; images are the only consumers. */
const CONTENT_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
}

function contentTypeOf(filePath) {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

/** Absolute paths passed on the command line, ignoring Electron's own switches. */
function filesFromArgs(argv) {
  const files = []
  for (const argument of argv.slice(1)) {
    if (argument.startsWith('-') || argument.length === 0 || argument === '.') continue
    const candidate = path.resolve(argument)
    try {
      if (fs.statSync(candidate).isFile()) files.push(candidate)
    } catch {
      if (MARKDOWN_EXTENSIONS.test(candidate)) files.push(candidate)
    }
  }
  return files
}

const flags = new Set(process.argv.filter(argument => argument.startsWith('--')).map(argument => argument.toLowerCase()))
const argvFiles = filesFromArgs(process.argv)

let pendingFile = argvFiles[0] ?? null
let mainWindow = null
/** Open documents are watched individually so every tab can react to edits. */
const watchedFiles = new Map()

/* ── Recent files ────────────────────────────────────────────────────────── */

function recentStorePath() {
  return path.join(app.getPath('userData'), 'recent.json')
}

function readRecent() {
  try {
    const parsed = JSON.parse(fs.readFileSync(recentStorePath(), 'utf8'))
    if (!Array.isArray(parsed)) return []
    return parsed.filter(entry => entry !== null && typeof entry.path === 'string').slice(0, 12)
  } catch {
    return []
  }
}

function writeRecent(entries) {
  try {
    fs.mkdirSync(path.dirname(recentStorePath()), { recursive: true })
    fs.writeFileSync(recentStorePath(), JSON.stringify(entries, null, 2), 'utf8')
  } catch {
    /* A read-only profile only costs the recent list. */
  }
}

function rememberFile(filePath) {
  const entry = { path: filePath, name: path.basename(filePath), dir: path.dirname(filePath), at: Date.now() }
  const rest = readRecent().filter(item => item.path.toLowerCase() !== filePath.toLowerCase())
  writeRecent([entry, ...rest].slice(0, 12))
}

/* ── File watching ───────────────────────────────────────────────────────── */

function watchFile(filePath, mtimeMs) {
  const key = filePath.toLowerCase()
  if (watchedFiles.has(key)) return
  watchedFiles.set(key, { path: filePath, mtimeMs })
  fs.watchFile(filePath, { interval: 700 }, current => {
    if (!current.isFile()) return
    const entry = watchedFiles.get(key)
    if (entry === undefined) return
    if (current.mtimeMs !== entry.mtimeMs) {
      entry.mtimeMs = current.mtimeMs
      mainWindow?.webContents.send('file-changed', filePath)
    }
  })
}

function unwatchAll() {
  for (const entry of watchedFiles.values()) fs.unwatchFile(entry.path)
  watchedFiles.clear()
}

/* ── Window ──────────────────────────────────────────────────────────────── */

/**
 * Paint the window chrome for one colour scheme.
 * Mica is only used while the viewer follows the system theme, because the
 * material itself follows Windows and would clash with a forced light/dark app.
 * @param options - resolved `dark` state and whether the theme is `auto`.
 */
function applyWindowTheme({ dark, auto }) {
  if (mainWindow === null) return
  const mica = supportsMica && auto
  try {
    mainWindow.setBackgroundMaterial(mica ? 'mica' : 'none')
  } catch {
    /* Older Windows builds do not support a material; the solid colour stays. */
  }
  mainWindow.setBackgroundColor(mica ? '#00000000' : (dark ? '#0d1117' : '#f3f3f3'))
  try {
    mainWindow.setTitleBarOverlay({
      color: mica ? '#00000000' : (dark ? '#0d1117' : '#f3f3f3'),
      symbolColor: dark ? '#e6edf3' : '#1b1f24',
      height: TITLEBAR_HEIGHT,
    })
  } catch {
    /* The overlay only exists on Windows with a hidden title bar. */
  }
}

function createWindow() {
  const iconPath = asset('markdown-reader.png')
  const dark = nativeTheme.shouldUseDarkColors
  const mica = supportsMica

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 880,
    minWidth: 560,
    minHeight: 420,
    // Shown immediately: a cold start takes a few seconds, and a hidden window
    // makes the first double-click look like it did nothing. The boot screen in
    // index.html covers the gap.
    show: true,
    title: PRODUCT_NAME,
    icon: fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: mica ? '#00000000' : (dark ? '#0d1117' : '#f3f3f3'),
      symbolColor: dark ? '#e6edf3' : '#1b1f24',
      height: TITLEBAR_HEIGHT,
    },
    backgroundColor: mica ? '#00000000' : (dark ? '#0d1117' : '#f3f3f3'),
    ...(mica ? { backgroundMaterial: 'mica' } : {}),
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  mainWindow.once('ready-to-show', () => logLine('first paint'))

  // Start maximised: a reader wants the page, not a small window. Capture modes
  // keep their fixed size so screenshots and layout checks stay deterministic.
  const devCapture = flags.has('--smoke') || process.argv.some(argument => argument.startsWith('--shot='))
  if (!devCapture) mainWindow.maximize()

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/iu.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('found-in-page', (_event, result) => {
    mainWindow?.webContents.send('find-result', {
      matches: result.matches,
      activeMatchOrdinal: result.activeMatchOrdinal ?? 0,
      finalUpdate: result.finalUpdate,
    })
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    event.preventDefault()
    if (/^https?:/iu.test(url)) void shell.openExternal(url)
  })

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (!app.isPackaged && input.type === 'keyDown' && input.key === 'F12') {
      mainWindow?.webContents.toggleDevTools()
      event.preventDefault()
    }
  })

  // Diagnostics: renderer console lines reach stdout during smoke runs.
  if (flags.has('--smoke')) {
    mainWindow.webContents.on('console-message', (...args) => {
      const detail = args[0]?.message !== undefined
        ? args[0]
        : { level: args[1], message: args[2], lineNumber: args[3], sourceId: args[4] }
      console.log(`[renderer:${detail.level}] ${detail.message} (${detail.sourceId ?? ''}:${detail.lineNumber ?? ''})`)
    })
    mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
      console.log(`[renderer] did-fail-load ${code} ${description} ${url}`)
    })
  }

  mainWindow.on('closed', () => {
    mainWindow = null
    unwatchAll()
  })

  mainWindow.webContents.on('did-finish-load', () => {
    logLine('renderer loaded')
  })

  mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
    logLine(`did-fail-load code=${code} ${description} ${url}`)
  })

  // A crashed renderer leaves a white window that ignores clicks; reload it so a
  // later double-click still lands somewhere usable.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logLine(`render-process-gone reason=${details.reason} exitCode=${details.exitCode}`)
    if (details.reason !== 'clean-exit' && mainWindow !== null && !mainWindow.isDestroyed()) {
      mainWindow.reload()
    }
  })

  // If the window never materialises, quit instead of leaving a process that would
  // make every later launch think an instance is already running.
  const startupWatchdog = setTimeout(() => {
    if (mainWindow === null) {
      logLine('watchdog: no window after 20s, exiting')
      app.exit(1)
    }
  }, 20000)
  mainWindow.once('ready-to-show', () => clearTimeout(startupWatchdog))

  const themeFlag = process.argv.find(argument => argument.startsWith('--theme='))
  const query = themeFlag === undefined ? undefined : { theme: themeFlag.slice('--theme='.length) }
  void mainWindow.loadFile(path.join(rendererDir, 'index.html'), query === undefined ? undefined : { query })
  logLine(`window created ${mainWindow.getSize().join('x')}`)
}

/* ── IPC ─────────────────────────────────────────────────────────────────── */

function registerIpc() {
  ipcMain.handle('app:initial-file', () => pendingFile)

  ipcMain.handle('dialog:open', async () => {
    const options = {
      title: '打开 Markdown 文件',
      properties: ['openFile'],
      filters: [
        { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    }
    const result = mainWindow === null
      ? await dialog.showOpenDialog(options)
      : await dialog.showOpenDialog(mainWindow, options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('file:read', (_event, target) => {
    if (typeof target !== 'string' || target.length === 0) return { ok: false, error: '没有文件路径' }
    try {
      const filePath = path.resolve(target)
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) return { ok: false, error: '目标不是一个文件' }
      if (stat.size > MAX_FILE_BYTES) return { ok: false, error: `文件超过 ${MAX_FILE_BYTES / 1024 / 1024}MB` }
      const text = fs.readFileSync(filePath, 'utf8')
      rememberFile(filePath)
      watchFile(filePath, stat.mtimeMs)
      return {
        ok: true,
        path: filePath,
        dir: path.dirname(filePath),
        name: path.basename(filePath),
        text,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle('recent:list', () => readRecent().map(entry => ({ path: entry.path, name: entry.name, dir: entry.dir })))
  ipcMain.handle('recent:clear', () => {
    writeRecent([])
    return true
  })

  ipcMain.handle('shell:external', async (_event, url) => {
    if (typeof url !== 'string' || !/^(?:https?|mailto):/iu.test(url)) return false
    await shell.openExternal(url)
    return true
  })

  ipcMain.handle('shell:open-path', async (_event, target) => {
    if (typeof target !== 'string') return false
    const result = await shell.openPath(target)
    return result === ''
  })

  ipcMain.handle('window:title', (_event, title) => {
    if (mainWindow === null) return
    mainWindow.setTitle(typeof title === 'string' && title.length > 0 ? title : PRODUCT_NAME)
  })

  ipcMain.handle('window:zoom', (_event, factor) => {
    if (mainWindow === null) return
    const value = Number(factor)
    if (!Number.isFinite(value)) return
    mainWindow.webContents.setZoomFactor(Math.min(3, Math.max(0.5, value)))
  })

  ipcMain.handle('find:start', (_event, text, options = {}) => {
    if (mainWindow === null || typeof text !== 'string' || text.length === 0) return false
    mainWindow.webContents.findInPage(text, {
      forward: options.forward !== false,
      findNext: Boolean(options.findNext),
    })
    return true
  })

  ipcMain.handle('find:stop', () => {
    mainWindow?.webContents.stopFindInPage('clearSelection')
    return true
  })

  ipcMain.handle('app:info', () => ({ version: app.getVersion(), packaged: app.isPackaged, mica: supportsMica }))

  ipcMain.handle('window:theme', (_event, state) => {
    applyWindowTheme({ dark: Boolean(state?.dark), auto: state?.auto !== false })
    return true
  })
}

/* ── Smoke test (development only) ───────────────────────────────────────── */

/**
 * Load a document, wait for diagrams, assert the rendered structure and print it
 * as JSON. Used by `npm run smoke`; also writes a screenshot when asked.
 */
async function runSmoke() {
  const target = pendingFile ?? path.join(appDir, 'sample', 'demo.md')
  if (!fs.existsSync(target)) {
    console.error(`smoke: sample not found: ${target}`)
    app.exit(1)
    return
  }
  const deadline = Date.now() + 15000
  const script = `(() => {
    const documentLoaded = document.getElementById('doc').hidden === false
    const blocks = document.querySelectorAll('.mermaid-block')
    const rendered = document.querySelectorAll('.mermaid-block[data-rendered]')
    const failed = document.querySelectorAll('.mermaid-block.mermaid-error')
    return {
      blocks: blocks.length,
      rendered: rendered.length,
      failed: failed.length,
      ready: documentLoaded && blocks.length > 0 && rendered.length + failed.length >= blocks.length,
    }
  })()`
  let state = { blocks: 0, rendered: 0, failed: 0, ready: true }
  while (Date.now() < deadline) {
    try {
      state = await mainWindow.webContents.executeJavaScript(script, true)
    } catch {
      /* The page may not be ready yet. */
    }
    if (state.ready) break
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  const report = await mainWindow.webContents.executeJavaScript(`(async () => {
    const firstBlock = document.querySelector('[data-mermaid]')
    const diagramHost = firstBlock?.querySelector('.diagram')
    const imageProbe = await new Promise(resolve => {
      const image = document.images[0]
      if (image === undefined) { resolve({ ok: false, reason: 'no image element' }); return }
      if (image.complete && image.naturalWidth > 0) {
        resolve({ ok: true, width: image.naturalWidth, height: image.naturalHeight })
        return
      }
      const probe = new Image()
      probe.onload = () => resolve({ ok: true, width: probe.naturalWidth, height: probe.naturalHeight })
      probe.onerror = () => resolve({ ok: false, reason: 'image load failed', src: image.src })
      probe.src = image.src
    })
    return {
      file: document.getElementById('file-name').textContent,
      hiddenDoc: document.getElementById('doc').hidden,
      headings: document.querySelectorAll('#content h1,#content h2,#content h3').length,
      outlineItems: document.querySelectorAll('#outline-list .outline-item').length,
      activeItems: document.querySelectorAll('#outline-list [data-active]').length,
      mermaidRendered: document.querySelectorAll('.mermaid-block[data-rendered] svg').length,
      mermaidFailed: document.querySelectorAll('.mermaid-block.mermaid-error').length,
      mermaidBlocks: document.querySelectorAll('[data-mermaid]').length,
      mermaidSvgLength: diagramHost?.innerHTML.length ?? 0,
      codeBlocks: document.querySelectorAll('.code-block').length,
      codeCopyButtons: document.querySelectorAll('.code-copy').length,
      math: document.querySelectorAll('.katex').length,
      frontmatterKeys: document.querySelectorAll('.frontmatter .fm-key').length,
      tables: document.querySelectorAll('#content table').length,
      images: [...document.images].map(image => ({ src: image.src.slice(0, 60), width: image.naturalWidth })),
      imageProbe,
      layout: document.getElementById('doc').dataset.outline,
      mica: document.documentElement.dataset.mica ?? 'off',
      diagramLog: window.__mdvDiagramLog ?? [],
      runtimeErrors: window.__mdvErrors ?? [],
    }
  })()`, true)
  console.log('SMOKE ' + JSON.stringify({ ...report, blocks: state.blocks }))
  const screenshotFlag = process.argv.find(argument => argument.startsWith('--screenshot='))
  if (screenshotFlag !== undefined) {
    const targetPath = screenshotFlag.slice('--screenshot='.length)
    await new Promise(resolve => setTimeout(resolve, 600))
    const image = await mainWindow.webContents.capturePage()
    fs.writeFileSync(targetPath, image.toPNG())
    console.log('SCREENSHOT ' + targetPath)
  }

  // Visual QA: one capture per document feature, plus the diagram overlay.
  const shotsFlag = process.argv.find(argument => argument.startsWith('--shots='))
  if (shotsFlag !== undefined) {
    const directory = shotsFlag.slice('--shots='.length)
    fs.mkdirSync(directory, { recursive: true })
    const targets = [
      ['01-top', null],
      ['02-mermaid', '[data-mermaid]'],
      ['03-code', '.code-block'],
      ['04-math', '.math-block'],
      ['05-image', '#content img'],
      ['06-end', '#content h2:last-of-type'],
    ]
    for (const [name, selector] of targets) {
      if (selector !== null) {
        await mainWindow.webContents.executeJavaScript(
          `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'start' })`, true)
        await new Promise(resolve => setTimeout(resolve, 450))
      }
      const image = await mainWindow.webContents.capturePage()
      fs.writeFileSync(path.join(directory, `${name}.png`), image.toPNG())
    }
    await mainWindow.webContents.executeJavaScript("document.querySelector('.diagram')?.click()", true)
    await new Promise(resolve => setTimeout(resolve, 700))
    const overlay = await mainWindow.webContents.capturePage()
    fs.writeFileSync(path.join(directory, '07-lightbox.png'), overlay.toPNG())
    await mainWindow.webContents.executeJavaScript(
      "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))", true)

    // Narrow pane: the rail becomes the chip + popover.
    mainWindow.setSize(620, 820)
    await new Promise(resolve => setTimeout(resolve, 500))
    await mainWindow.webContents.executeJavaScript("document.querySelector('#btn-chip')?.click()", true)
    await new Promise(resolve => setTimeout(resolve, 350))
    const narrow = await mainWindow.webContents.capturePage()
    fs.writeFileSync(path.join(directory, '08-narrow.png'), narrow.toPNG())
    const narrowLayout = await mainWindow.webContents.executeJavaScript(
      "document.getElementById('doc').dataset.outline", true)
    console.log('NARROW ' + narrowLayout)
    await mainWindow.webContents.executeJavaScript(
      "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))", true)

    // Dark scheme.
    await mainWindow.webContents.executeJavaScript(
      "document.getElementById('btn-theme').click(); document.getElementById('btn-theme').click()", true)
    await new Promise(resolve => setTimeout(resolve, 600))
    const dark = await mainWindow.webContents.capturePage()
    fs.writeFileSync(path.join(directory, '09-dark.png'), dark.toPNG())
    await mainWindow.webContents.executeJavaScript(
      "document.querySelector('[data-mermaid]')?.scrollIntoView({ block: 'start' })", true)
    await new Promise(resolve => setTimeout(resolve, 800))
    const darkDiagram = await mainWindow.webContents.capturePage()
    fs.writeFileSync(path.join(directory, '10-dark-mermaid.png'), darkDiagram.toPNG())
    mainWindow.setSize(1120, 860)
    console.log('SHOTS ' + directory)
  }

  // Clicking an outline row must not scroll the rail itself (it used to centre
  // the selection, which read as jitter while the document scrolled).
  const jumpProbe = await mainWindow.webContents.executeJavaScript(`(async () => {
    const nav = document.getElementById('outline-nav')
    const before = nav.scrollTop
    const items = [...document.querySelectorAll('#outline-list .outline-item')]
    const clickedIndex = Math.min(10, items.length - 1)
    const target = items[clickedIndex]
    if (target !== undefined) target.click()
    await new Promise(resolve => setTimeout(resolve, 800))
    const activeIndex = items.findIndex(item => item.hasAttribute('data-active'))
    const view = document.getElementById('viewport')
    view.scrollTo(0, 0)
    return {
      before,
      after: nav.scrollTop,
      clicked: items.length > 0,
      clickedIndex,
      activeIndex,
    }
  })()`, true)
  console.log('JUMP ' + JSON.stringify(jumpProbe))

  // Scroll-spy check: at the very bottom the last row must be the active one.
  const spy = await mainWindow.webContents.executeJavaScript(`(async () => {
    const view = document.getElementById('viewport')
    // Layout can still grow while fonts/diagrams settle; scroll twice with a settle
    // window so "at the bottom" means the final height, not an intermediate one.
    view.scrollTo(0, view.scrollHeight)
    await new Promise(resolve => setTimeout(resolve, 400))
    view.scrollTo(0, view.scrollHeight)
    await new Promise(resolve => setTimeout(resolve, 600))
    const items = [...document.querySelectorAll('#outline-list .outline-item')]
    const active = items.findIndex(item => item.hasAttribute('data-active'))
    const atEnd = active === items.length - 1 && items.length > 0
    const metrics = {
      scrollTop: Math.round(view.scrollTop),
      scrollHeight: Math.round(view.scrollHeight),
      clientHeight: Math.round(view.clientHeight),
    }
    view.scrollTo({ top: 0, behavior: 'auto' })
    return { active, total: items.length, atEnd, metrics }
  })()`, true)
  console.log('SPY ' + JSON.stringify(spy))

  // Find-in-page: the bar must report a match count, then close cleanly.
  const findProbe = await mainWindow.webContents.executeJavaScript(`(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    document.getElementById('btn-find').click()
    const input = document.getElementById('find-input')
    const label = document.getElementById('find-count')
    for (let attempt = 0; attempt < 3; attempt += 1) {
      input.value = 'Mermaid'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise(resolve => setTimeout(resolve, 700))
      if (label.textContent.length > 0) break
    }
    const count = label.textContent
    document.getElementById('find-close').click()
    return count
  })()`, true)
  console.log('FIND ' + JSON.stringify(findProbe))

  // Open a second document so the tab checks below always have two tabs.
  const secondFile = path.join(appDir, 'sample', 'notes.md')
  if (fs.existsSync(secondFile)) {
    mainWindow.webContents.send('open-file', secondFile)
    await new Promise(resolve => setTimeout(resolve, 900))
  }

  // Recent-files menu and the tab bar are captured last: they steal focus.
  if (shotsFlag !== undefined) {
    const directory = shotsFlag.slice('--shots='.length)
    await mainWindow.webContents.executeJavaScript("document.getElementById('btn-recent').click()", true)
    await new Promise(resolve => setTimeout(resolve, 700))
    const recentMenu = await mainWindow.webContents.capturePage()
    fs.writeFileSync(path.join(directory, '11-recent.png'), recentMenu.toPNG())

    // The popover must follow the window when it is maximized while open.
    mainWindow.maximize()
    await new Promise(resolve => setTimeout(resolve, 700))
    const maximized = await mainWindow.webContents.capturePage()
    fs.writeFileSync(path.join(directory, '12-recent-maximized.png'), maximized.toPNG())
    mainWindow.unmaximize()
    await new Promise(resolve => setTimeout(resolve, 400))
    await mainWindow.webContents.executeJavaScript("document.getElementById('btn-recent').click()", true)

    const tabsShot = await mainWindow.webContents.capturePage()
    fs.writeFileSync(path.join(directory, '13-tabs.png'), tabsShot.toPNG())
  }
  // Ctrl+wheel in the diagram lightbox must zoom the diagram, not the window.
  const zoomProbe = await mainWindow.webContents.executeJavaScript(`(async () => {
    const diagram = document.querySelector('.diagram')
    if (diagram === null) return { skipped: true }
    diagram.click()
    await new Promise(resolve => setTimeout(resolve, 500))
    const windowLabel = document.getElementById('zoom-label')
    const layer = document.querySelector('.lightbox')
    const body = layer?.querySelector('.lightbox-body')
    const diagramLabel = layer?.querySelector('.lightbox-zoom')
    const windowBefore = windowLabel.textContent
    const diagramBefore = diagramLabel?.textContent ?? ''
    body?.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true }))
    await new Promise(resolve => setTimeout(resolve, 250))
    const windowAfter = windowLabel.textContent
    const diagramAfter = diagramLabel?.textContent ?? ''
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await new Promise(resolve => setTimeout(resolve, 250))
    return { skipped: false, windowBefore, windowAfter, diagramBefore, diagramAfter }
  })()`, true)
  console.log('ZOOM ' + JSON.stringify(zoomProbe))

  // Outline rail: its last row must be reachable and the rail must not hang below
  // the scrollport (a viewport-based max-height used to clip the tail).
  const railProbe = await mainWindow.webContents.executeJavaScript(`(async () => {
    const nav = document.getElementById('outline-nav')
    const view = document.getElementById('viewport')
    const saved = nav.style.maxHeight
    nav.style.maxHeight = '180px'
    nav.scrollTop = nav.scrollHeight
    await new Promise(resolve => setTimeout(resolve, 300))
    const items = [...nav.querySelectorAll('.outline-item')]
    const last = items[items.length - 1]
    const navRect = nav.getBoundingClientRect()
    const lastRect = last.getBoundingClientRect()
    const reachable = lastRect.bottom <= navRect.bottom + 1
    nav.style.maxHeight = saved
    nav.scrollTop = 0
    return {
      reachable,
      navBottomWithinViewport: navRect.bottom <= view.getBoundingClientRect().bottom + 1,
    }
  })()`, true)
  console.log('RAIL ' + JSON.stringify(railProbe))

  // Tabs: each tab keeps its own scroll position, and the bar shows for 2+ docs.
  const tabProbe = await mainWindow.webContents.executeJavaScript(`(async () => {
    const view = document.getElementById('viewport')
    const tabs = [...document.querySelectorAll('.tab')]
    if (tabs.length < 2) return { count: tabs.length, deep: 0, back: -1, hidden: document.getElementById('tabbar').hidden }
    tabs[0].click()
    await new Promise(resolve => setTimeout(resolve, 350))
    view.scrollTo(0, view.scrollHeight)
    await new Promise(resolve => setTimeout(resolve, 350))
    const deep = view.scrollTop
    tabs[1].click()
    await new Promise(resolve => setTimeout(resolve, 350))
    const second = view.scrollTop
    tabs[0].click()
    await new Promise(resolve => setTimeout(resolve, 350))
    return {
      count: tabs.length,
      deep,
      second,
      back: view.scrollTop,
      hidden: document.getElementById('tabbar').hidden,
    }
  })()`, true)
  console.log('TABS ' + JSON.stringify(tabProbe))
  const passed = report.hiddenDoc === false
    && report.headings >= 5
    && report.outlineItems >= 5
    && report.activeItems === 1
    && report.mermaidRendered >= 1
    && report.codeBlocks >= 2
    && report.math >= 1
    && report.frontmatterKeys >= 1
    && report.images.some(image => image.width > 0)
    && spy.atEnd === true
    && Math.abs((jumpProbe.after ?? 0) - (jumpProbe.before ?? 0)) <= 2
    && jumpProbe.activeIndex === jumpProbe.clickedIndex
    && zoomProbe.skipped === false
    && zoomProbe.windowBefore === zoomProbe.windowAfter
    && zoomProbe.diagramBefore !== zoomProbe.diagramAfter
    && railProbe.reachable === true
    && railProbe.navBottomWithinViewport === true
    && tabProbe.count === 2
    && tabProbe.hidden === false
    && Math.abs((tabProbe.back ?? 0) - (tabProbe.deep ?? 0)) <= 4
    && /^\d+\/\d+$/u.test(findProbe)
  console.log(passed ? 'SMOKE-PASS' : 'SMOKE-FAIL')
  app.exit(passed ? 0 : 1)
}

/* ── Diagnostics ─────────────────────────────────────────────────────────── */

const LOG_MAX_BYTES = 256 * 1024

/** Append one line to `%APPDATA%\MarkdownReader\startup.log` (trimmed when large).
 *  A double-click that silently does nothing leaves no other trace, so this is the
 *  file to ask for when a launch failure is reported. Never throws. */
function logLine(message) {
  try {
    const file = path.join(app.getPath('userData'), 'startup.log')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    try {
      if (fs.statSync(file).size > LOG_MAX_BYTES) fs.rmSync(file, { force: true })
    } catch {
      /* No log yet, or it cannot be trimmed. */
    }
    fs.appendFileSync(file, `${new Date().toISOString()} ${message}\n`, 'utf8')
  } catch {
    /* Logging must never break startup. */
  }
}

/* ── Lifecycle ───────────────────────────────────────────────────────────── */

protocol.registerSchemesAsPrivileged([{
  scheme: 'mdview',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: false },
}])

/**
 * Open a file handed over by Explorer or a second launch.
 * The window may not exist yet (the previous window was closed, or start-up is
 * still in progress), so the request is kept as `pendingFile` and replayed by the
 * renderer on start; a missing window is recreated instead of dropping the file.
 */
function deliverFile(filePath) {
  pendingFile = filePath
  if (mainWindow === null || mainWindow.isDestroyed()) {
    logLine(`deliver: window missing, recreating for ${filePath}`)
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
  const contents = mainWindow.webContents
  if (contents.isLoading()) {
    contents.once('did-finish-load', () => contents.send('open-file', filePath))
  } else {
    contents.send('open-file', filePath)
  }
}

const singleInstance = app.requestSingleInstanceLock({ file: pendingFile })
if (!singleInstance) {
  logLine(`secondary instance exited, argv=${process.argv.slice(1).join(' ')}`)
  app.quit()
} else {
  app.on('second-instance', (_event, argv, _cwd, data) => {
    const incoming = filesFromArgs(argv)[0] ?? data?.file ?? null
    logLine(`second-instance file=${incoming ?? '(none)'}`)
    if (incoming !== null && typeof incoming === 'string') {
      deliverFile(incoming)
      return
    }
    if (mainWindow !== null) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })

  app.on('window-all-closed', () => {
    app.quit()
  })

  app.whenReady().then(async () => {
    logLine(`ready pid=${process.pid} packaged=${app.isPackaged} argv=${process.argv.slice(1).join(' ')}`)
    app.setAppUserModelId('com.local.markdownreader')
    Menu.setApplicationMenu(null)

    protocol.handle('mdview', request => {
      try {
        const url = new URL(request.url)
        if (url.hostname !== 'local') return new Response('Not found', { status: 404 })
        const target = url.searchParams.get('path') ?? ''
        if (target.length === 0) return new Response('Not found', { status: 404 })
        const stat = fs.statSync(target)
        if (!stat.isFile()) return new Response('Not found', { status: 404 })
        const body = fs.readFileSync(target)
        return new Response(body, {
          status: 200,
          headers: { 'content-type': contentTypeOf(target), 'cache-control': 'no-cache' },
        })
      } catch {
        return new Response('Not found', { status: 404 })
      }
    })

    registerIpc()

    if (flags.has('--smoke') && pendingFile === null) {
      pendingFile = path.join(appDir, 'sample', 'demo.md')
    }

    createWindow()

    // Capture one screenshot and quit — handy for checking states without a file.
    const shotFlag = process.argv.find(argument => argument.startsWith('--shot='))
    if (shotFlag !== undefined) {
      mainWindow.webContents.once('did-finish-load', () => {
        setTimeout(async () => {
          // The compositor may not be ready on the first attempt; retry briefly.
          for (let attempt = 0; attempt < 5; attempt += 1) {
            try {
              const image = await mainWindow.webContents.capturePage()
              fs.writeFileSync(shotFlag.slice('--shot='.length), image.toPNG())
              console.log('SHOT ok')
              app.exit(0)
              return
            } catch (error) {
              if (attempt === 4) {
                console.error('SHOT failed', error)
                app.exit(1)
                return
              }
              await new Promise(resolve => setTimeout(resolve, 500))
            }
          }
        }, 1200)
      })
    }

    if (flags.has('--smoke')) {
      mainWindow.webContents.once('did-finish-load', () => {
        void runSmoke()
      })
    }
  })
}

// Surface unexpected failures instead of leaving a silent blank window.
process.on('uncaughtException', error => {
  console.error('[markdown-reader] uncaught', error)
  logLine(`uncaught ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
})
