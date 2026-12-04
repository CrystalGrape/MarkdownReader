/**
 * Application shell: toolbar, file loading, outline navigation, find, zoom and
 * the empty/error states. Rendering itself lives in markdown.js and diagram.js.
 */
import './styles.css'
import 'katex/dist/katex.min.css'
import { renderDocument, escapeHtml } from './markdown.js'
import { pairHeadings } from './outline.js'
import { configureDiagrams, preloadMermaid, renderDiagrams, redrawDiagrams } from './diagram.js'

const api = window.viewer

/** Runtime failures kept where a smoke run can read them. */
const runtimeErrors = []
window.__mdvErrors = runtimeErrors
window.addEventListener('error', event => {
  runtimeErrors.push(String(event.message ?? event.error ?? 'error'))
})
window.addEventListener('unhandledrejection', event => {
  runtimeErrors.push(String(event.reason?.message ?? event.reason ?? 'unhandled rejection'))
})

/** Where a chapter is considered "current", in pixels below the scrollport's own top
 *  edge. Both the jump and the scroll-spy use this one value, so a heading lands
 *  exactly on the line that later selects it — no dependency on the window height,
 *  the toolbar, the tab bar, or CSS scroll margins. */
const READING_OFFSET = 16
/** Below this content width the rail gives way to the chip + popover. */
const NARROW_PANE = 560
const COLLAPSED_KEY = 'markdown-viewer:outline-collapsed'
const THEME_KEY = 'markdown-viewer:theme'
const RAIL_WIDTH = 224
const RAIL_GAP = 32
const PAGE_GUTTER = 64

const $ = id => document.getElementById(id)
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

/** Read one persisted preference without letting storage errors break start-up. */
function readPreference(key, fallback) {
  try {
    const value = window.localStorage.getItem(key)
    return value === null ? fallback : value
  } catch {
    return fallback
  }
}

function writePreference(key, value) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    /* A read-only storage only costs the preference. */
  }
}

const elements = {
  open: $('btn-open'),
  recent: $('btn-recent'),
  recentMenu: $('recent-menu'),
  appTitle: $('app-title'),
  titleZone: $('title-zone'),
  fileName: $('file-name'),
  fileDir: $('file-dir'),
  viewport: $('viewport'),
  tabbar: $('tabbar'),
  tabs: $('tabs'),
  newTab: $('btn-new-tab'),
  progress: $('progress').firstElementChild,
  findBar: $('find-bar'),
  findInput: $('find-input'),
  findCount: $('find-count'),
  findPrev: $('find-prev'),
  findNext: $('find-next'),
  findClose: $('find-close'),
  findButton: $('btn-find'),
  outlineButton: $('btn-outline'),
  themeButton: $('btn-theme'),
  zoomOut: $('btn-zoom-out'),
  zoomIn: $('btn-zoom-in'),
  zoomLabel: $('zoom-label'),
  empty: $('empty'),
  emptyOpen: $('btn-empty-open'),
  emptyError: $('empty-error'),
  doc: $('doc'),
  rail: $('rail'),
  railHide: $('btn-rail-hide'),
  outlineNav: $('outline-nav'),
  outlineList: $('outline-list'),
  chip: $('btn-chip'),
  popover: $('popover'),
  popoverList: $('popover-list'),
  pin: $('btn-pin'),
  content: $('content'),
  toast: $('toast'),
}

const state = {
  tabs: [],
  activeId: null,
  path: '',
  dir: '',
  name: '',
  text: '',
  rows: [],
  paired: [],
  active: 0,
  theme: readPreference(THEME_KEY, 'auto'),
  collapsed: readPreference(COLLAPSED_KEY, '0') === '1',
  zoom: 1,
  findOpen: false,
  loadToken: 0,
  mica: false,
}

/* ── Theme ───────────────────────────────────────────────────────────────── */

const THEME_ICONS = {
  auto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/><path d="M12 4.5a7.5 7.5 0 0 1 0 15Z" fill="currentColor" stroke="none"/></svg>',
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13.2A8.2 8.2 0 0 1 10.8 4a8.5 8.5 0 1 0 9.2 9.2Z"/></svg>',
}

const THEME_LABELS = { auto: '主题：跟随系统', light: '主题：浅色', dark: '主题：深色' }

const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')

function resolvedTheme() {
  if (state.theme === 'light' || state.theme === 'dark') return state.theme
  return mediaQuery.matches ? 'dark' : 'light'
}

function applyTheme() {
  const dark = resolvedTheme() === 'dark'
  const auto = state.theme === 'auto'
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.dataset.mica = state.mica && auto ? 'on' : 'off'
  elements.themeButton.innerHTML = THEME_ICONS[state.theme]
  elements.themeButton.title = `${THEME_LABELS[state.theme]}（点击切换）`
  api?.setWindowTheme({ dark, auto })
  configureDiagrams(dark)
  const tab = activeTab(); if (tab !== null && tab.diagramsRendered) void redrawDiagrams(tab.pane)
}

function cycleTheme() {
  const order = ['auto', 'light', 'dark']
  state.theme = order[(order.indexOf(state.theme) + 1) % order.length]
  writePreference(THEME_KEY, state.theme)
  applyTheme()
}

mediaQuery.addEventListener('change', () => {
  if (state.theme === 'auto') applyTheme()
})

/* ── Toast ───────────────────────────────────────────────────────────────── */

let toastTimer = 0

/**
 * Show one transient message, optionally with a single action button.
 * @param text - message text.
 * @param action - `label` and `run` for the action button, when there is one.
 */
function showToast(text, action = null) {
  elements.toast.replaceChildren()
  const label = document.createElement('span')
  label.className = 'toast-text'
  label.textContent = text
  elements.toast.append(label)
  if (action !== null) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'toast-action'
    button.textContent = action.label
    button.addEventListener('click', () => {
      hideToast()
      action.run()
    })
    elements.toast.append(button)
  }
  elements.toast.dataset.show = ''
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(hideToast, action === null ? 2600 : 9000)
}

function hideToast() {
  delete elements.toast.dataset.show
  window.clearTimeout(toastTimer)
}

/* ── Tabs and document loading ───────────────────────────────────────────── */

const TAB_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h7l4.5 4.5v12a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M13.5 3.5V8H18"/></svg>'
const TAB_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg>'

let tabSequence = 0

function activeTab() {
  return state.tabs.find(candidate => candidate.id === state.activeId) ?? null
}

/** Mirror the active tab onto `state` so the outline and scroll code keeps working. */
function syncFromTab(tab) {
  state.path = tab.path
  state.dir = tab.dir
  state.name = tab.name
  state.text = tab.text
  state.rows = tab.rows
  state.paired = tab.paired
  state.active = tab.activeIndex
}

function showEmpty() {
  elements.empty.hidden = false
  elements.emptyError.hidden = true
  delete elements.empty.dataset.error
  elements.doc.hidden = true
  elements.titleZone.hidden = true
  elements.appTitle.hidden = false
  elements.tabbar.hidden = true
}

function showDocument() {
  elements.empty.hidden = true
  elements.emptyError.hidden = true
  delete elements.empty.dataset.error
  elements.doc.hidden = false
  elements.titleZone.hidden = false
  elements.appTitle.hidden = true
}

function showError(message, path) {
  state.rows = []
  state.paired = []
  showEmpty()
  elements.empty.dataset.error = ''
  elements.emptyError.replaceChildren()
  elements.emptyError.hidden = false
  const box = document.createElement('div')
  box.className = 'error-state'
  box.innerHTML = '<h2>无法打开这个文件</h2>'
    + `<p>${escapeHtml(message)}</p>`
    + `<p><code>${escapeHtml(path ?? '')}</code></p>`
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.className = 'primary-button'
  retry.textContent = '换一个文件'
  retry.addEventListener('click', openDialog)
  box.append(retry)
  elements.emptyError.append(box)
  api?.setTitle('Markdown 阅读器')
}

function renderTabbar() {
  elements.tabs.replaceChildren()
  for (const tab of state.tabs) {
    const item = document.createElement('div')
    item.className = 'tab'
    item.setAttribute('role', 'tab')
    item.dataset.tabId = String(tab.id)
    item.title = tab.path
    item.setAttribute('aria-selected', tab.id === state.activeId ? 'true' : 'false')

    const icon = document.createElement('span')
    icon.className = 'tab-icon'
    icon.innerHTML = TAB_ICON
    const name = document.createElement('span')
    name.className = 'tab-name'
    name.textContent = tab.name
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'tab-close'
    close.setAttribute('aria-label', `关闭 ${tab.name}`)
    close.innerHTML = TAB_CLOSE

    item.append(icon, name, close)
    item.addEventListener('mousedown', event => {
      if (event.button !== 1) return
      event.preventDefault()
      closeTab(tab.id)
    })
    item.addEventListener('click', () => activateTab(tab.id))
    close.addEventListener('click', event => {
      event.stopPropagation()
      closeTab(tab.id)
    })
    elements.tabs.append(item)
  }
  elements.tabs.querySelector('[aria-selected="true"]')
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function updateTitle() {
  const tab = activeTab()
  if (tab === null) {
    api?.setTitle('Markdown 阅读器')
    return
  }
  elements.fileName.textContent = tab.name
  elements.fileDir.textContent = tab.dir
  elements.fileDir.title = tab.path
  api?.setTitle(`${tab.name} — Markdown 阅读器`)
}

/**
 * Show one tab: swap the visible pane, restore its scroll position and rebuild
 * the outline from its own headings.
 * @param id - tab id to activate.
 */
function activateTab(id) {
  const next = state.tabs.find(tab => tab.id === id)
  if (next === undefined || next.id === state.activeId) return
  const previous = activeTab()
  if (previous !== null) previous.scrollTop = elements.viewport.scrollTop

  for (const tab of state.tabs) tab.pane.hidden = tab.id !== next.id
  state.activeId = next.id
  syncFromTab(next)
  elements.tabbar.hidden = state.tabs.length === 0
  showDocument()
  updateTitle()
  renderTabbar()

  elements.outlineList.replaceChildren()
  elements.popoverList.replaceChildren()
  buildOutline()
  applyLayout()
  state.paired = pairHeadings(next.pane, next.rows)
  setActive(next.activeIndex, { force: true, scrollOutline: false })
  elements.viewport.scrollTo({ top: next.scrollTop, behavior: 'auto' })
  scheduleMeasure()
  scheduleDiagrams(next)
  syncRailHeight()
  if (typeof ResizeObserver === 'function') observeContent()
}

/**
 * Close one tab, activating its neighbour; closing the last one returns to the
 * empty state instead of closing the window.
 */
function closeTab(id) {
  const index = state.tabs.findIndex(tab => tab.id === id)
  if (index === -1) return
  const [removed] = state.tabs.splice(index, 1)
  removed.pane.remove()
  if (state.tabs.length === 0) {
    state.activeId = null
    state.rows = []
    state.paired = []
    renderTabbar()
    showEmpty()
    updateTitle()
    return
  }
  if (state.activeId === id) {
    state.activeId = null
    const neighbour = state.tabs[Math.min(index, state.tabs.length - 1)]
    syncFromTab(neighbour)
    activateTab(neighbour.id)
  } else {
    renderTabbar()
    elements.tabbar.hidden = state.tabs.length === 0
  }
}

function cycleTab(direction) {
  if (state.tabs.length < 2) return
  const index = state.tabs.findIndex(tab => tab.id === state.activeId)
  const next = (index + direction + state.tabs.length) % state.tabs.length
  activateTab(state.tabs[next].id)
}

/**
 * Load one file into a new tab (or focus the tab that already shows it).
 * @param path - absolute path handed over by the main process.
 */
async function openDocument(path) {
  const token = state.loadToken += 1
  hideToast()
  const existing = state.tabs.find(tab => tab.path.toLowerCase() === String(path).toLowerCase())
  if (existing !== undefined) {
    activateTab(existing.id)
    return
  }
  let result
  try {
    result = await api.readFile(path)
  } catch (error) {
    showError(String(error?.message ?? error), path)
    return
  }
  if (token !== state.loadToken) return
  if (!result?.ok) {
    showError(result?.error ?? '文件不可读', path)
    return
  }

  const pane = document.createElement('div')
  pane.className = 'markdown-body tab-pane'
  pane.hidden = true
  const model = renderDocument(result.text, { baseDir: result.dir })
  pane.innerHTML = `${model.frontmatterHtml}${model.html}`
  elements.content.append(pane)

  const tab = {
    id: tabSequence += 1,
    path: result.path,
    dir: result.dir,
    name: result.name,
    text: result.text,
    rows: model.rows,
    paired: [],
    activeIndex: 0,
    pane,
    scrollTop: 0,
    diagramsRendered: false,
    diagramTimer: 0,
  }
  state.tabs.push(tab)
  state.activeId = null
  activateTab(tab.id)
  if (state.findOpen) {
    api?.stopFind()
    runFind(false)
  }
}

/** Re-read one tab's file from disk, keeping its place in the tab list. */
async function reloadTab(tab) {
  const result = await api.readFile(tab.path)
  if (!result?.ok) {
    showToast(result?.error ?? '重新加载失败')
    return
  }
  const scroll = tab.id === state.activeId ? elements.viewport.scrollTop : tab.scrollTop
  const model = renderDocument(result.text, { baseDir: result.dir })
  tab.text = result.text
  tab.pane.innerHTML = `${model.frontmatterHtml}${model.html}`
  tab.rows = model.rows
  tab.paired = []
  tab.activeIndex = 0
  tab.diagramsRendered = false
  if (tab.id !== state.activeId) return
  syncFromTab(tab)
  elements.outlineList.replaceChildren()
  elements.popoverList.replaceChildren()
  buildOutline()
  applyLayout()
  state.paired = pairHeadings(tab.pane, tab.rows)
  setActive(0, { force: true, scrollOutline: false })
  elements.viewport.scrollTo({ top: scroll, behavior: 'auto' })
  scheduleDiagrams(tab)
  scheduleMeasure()
}

/** Render a tab's diagrams once it is visible: Mermaid measures real layout. */
function scheduleDiagrams(tab) {
  if (tab.diagramsRendered) return
  window.clearTimeout(tab.diagramTimer)
  tab.diagramTimer = window.setTimeout(async () => {
    if (tab.pane.hidden) return
    await renderDiagrams(tab.pane)
    tab.diagramsRendered = true
  }, 120)
}
/* ── Outline ─────────────────────────────────────────────────────────────── */

function buildOutline() {
  const rows = state.rows
  const makeItem = (row, index) => {
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'outline-item'
    button.dataset.index = String(index)
    button.dataset.level = String(row.level)
    button.title = row.text
    button.textContent = row.text
    item.append(button)
    return item
  }
  const hasOutline = rows.length > 1
  elements.outlineList.hidden = !hasOutline
  elements.popoverList.hidden = !hasOutline
  if (!hasOutline) {
    elements.chip.hidden = true
    return
  }
  elements.chip.hidden = false
  const railFragment = document.createDocumentFragment()
  const popoverFragment = document.createDocumentFragment()
  for (let index = 0; index < rows.length; index += 1) {
    railFragment.append(makeItem(rows[index], index))
    popoverFragment.append(makeItem(rows[index], index))
  }
  elements.outlineList.append(railFragment)
  elements.popoverList.append(popoverFragment)
}

/** Size the outline rail against the real scrollport: toolbar/tab-bar heights move,
 *  and a viewport-based maximum is what keeps the last row reachable. */
function syncRailHeight() {
  const available = elements.viewport.clientHeight - 12
  elements.rail.style.maxHeight = `${Math.max(120, available)}px`
}

function applyLayout() {
  const wide = window.innerWidth - PAGE_GUTTER - (RAIL_WIDTH + RAIL_GAP) >= NARROW_PANE
  const hasOutline = state.rows.length > 1
  const mode = !hasOutline ? 'none' : (state.collapsed || !wide ? 'chip' : 'rail')
  syncRailHeight()
  elements.doc.dataset.outline = mode
  elements.outlineButton.disabled = !hasOutline
  elements.outlineButton.style.opacity = hasOutline ? '' : '0.4'
  elements.pin.hidden = !(mode === 'chip' && wide && hasOutline)
  if (mode !== 'chip') {
    closePopover()
    if (!hasOutline) elements.chip.hidden = true
  }
}

function setActive(index, options = {}) {
  if (state.rows.length === 0) return
  const target = Math.max(0, Math.min(index, state.rows.length - 1))
  if (state.active === target && !options.force) {
    if (options.scrollOutline !== false) scrollOutlineToActive()
    return
  }
  state.active = target
  const current = activeTab()
  if (current !== null) current.activeIndex = target
  for (const list of [elements.outlineList, elements.popoverList]) {
    for (const item of list.querySelectorAll('.outline-item')) {
      const isActive = Number(item.dataset.index) === target
      if (isActive) item.dataset.active = ''
      else delete item.dataset.active
      if (isActive) item.setAttribute('aria-current', 'location')
      else item.removeAttribute('aria-current')
    }
  }
  if (options.scrollOutline !== false) scrollOutlineToActive()
}

function scrollOutlineToActive() {
  const nav = elements.outlineNav
  const item = nav.querySelector('[data-active]')
  if (item === null) return
  // Only nudge the rail when the active row has actually left the visible area,
  // and only by the distance needed. Centring it on every change made the list
  // look like it was jumping around while the document scrolled.
  const navRect = nav.getBoundingClientRect()
  const itemRect = item.getBoundingClientRect()
  const margin = 8
  const above = itemRect.top < navRect.top + margin
  const below = itemRect.bottom > navRect.bottom - margin
  if (!above && !below) return
  const delta = above
    ? itemRect.top - navRect.top - margin
    : itemRect.bottom - navRect.bottom + margin
  nav.scrollTo({ top: Math.max(0, nav.scrollTop + delta), behavior: reduceMotion() ? 'auto' : 'smooth' })
}

function jumpTo(index) {
  const node = state.paired[index] ?? null
  if (node === null) return
  // The clicked row is already visible, so the rail must not move at all.
  setActive(index, { force: true, scrollOutline: false })
  // Align the heading to the same line the scroll-spy measures, computed from the
  // live geometry instead of a CSS scroll margin.
  const view = elements.viewport
  const delta = node.getBoundingClientRect().top - view.getBoundingClientRect().top - READING_OFFSET
  view.scrollTo({ top: view.scrollTop + delta, behavior: reduceMotion() ? 'auto' : 'smooth' })
}

function closePopover() {
  elements.popover.hidden = true
  elements.chip.setAttribute('aria-expanded', 'false')
}

function togglePopover() {
  if (elements.popover.hidden) {
    elements.popover.hidden = false
    elements.chip.setAttribute('aria-expanded', 'true')
    elements.chip.focus()
  } else {
    closePopover()
  }
}

function setCollapsed(collapsed) {
  state.collapsed = collapsed
  writePreference(COLLAPSED_KEY, collapsed ? '1' : '0')
  applyLayout()
  if (!collapsed) window.setTimeout(scrollOutlineToActive, 0)
}

/* ── Scroll spy ──────────────────────────────────────────────────────────── */

let measureFrame = 0

function scheduleMeasure() {
  if (measureFrame !== 0) return
  measureFrame = requestAnimationFrame(measureActive)
}

function measureActive() {
  measureFrame = 0
  updateProgress()
  if (state.rows.length === 0) return
  const pane = activeTab()?.pane ?? elements.content
  const headingCount = pane.querySelectorAll('h1, h2, h3').length
  if (state.paired.length !== headingCount) {
    state.paired = pairHeadings(pane, state.rows)
  }
  const nodes = state.paired
  // One pixel of slack: a heading jumped to the line must still count as reached.
  const line = elements.viewport.getBoundingClientRect().top + READING_OFFSET + 1
  let index = 0
  for (let position = 0; position < nodes.length; position += 1) {
    const node = nodes[position]
    if (node !== null && node.getBoundingClientRect().top <= line) index = position
  }
  // A last section too short to reach the top stays below the line; at the end of
  // the page it is the section being read.
  const view = elements.viewport
  const atEnd = view.scrollTop + view.clientHeight >= view.scrollHeight - 2
  if (atEnd && nodes.length > 0) index = nodes.length - 1
  setActive(index)
}

/** Fill the thin reading-progress bar under the toolbar. */
function updateProgress() {
  const view = elements.viewport
  const range = view.scrollHeight - view.clientHeight
  const ratio = range <= 0 ? 0 : Math.min(1, Math.max(0, view.scrollTop / range))
  elements.progress.style.width = `${(ratio * 100).toFixed(2)}%`
}

elements.viewport.addEventListener('scroll', scheduleMeasure, { passive: true })
window.addEventListener('resize', () => {
  applyLayout()
  syncRailHeight()
  scheduleMeasure()
  positionRecentMenu()
}, { passive: true })

let contentObserver = null

function observeContent() {
  contentObserver?.disconnect()
  contentObserver = new ResizeObserver(scheduleMeasure)
  contentObserver.observe(activeTab()?.pane ?? elements.content)
}

/* ── Find ────────────────────────────────────────────────────────────────── */

let findTimer = 0

function openFind() {
  state.findOpen = true
  elements.findBar.dataset.open = ''
  elements.findInput.focus()
  elements.findInput.select()
  if (elements.findInput.value.length > 0) runFind(false)
}

function closeFind() {
  state.findOpen = false
  delete elements.findBar.dataset.open
  window.clearTimeout(findTimer)
  elements.findCount.textContent = ''
  api?.stopFind()
}

function runFind(next) {
  const query = elements.findInput.value
  window.clearTimeout(findTimer)
  if (query.length === 0) {
    elements.findCount.textContent = ''
    api?.stopFind()
    return
  }
  api?.find(query, { forward: true, findNext: next })
}

elements.findInput.addEventListener('input', () => {
  window.clearTimeout(findTimer)
  findTimer = window.setTimeout(() => runFind(false), 180)
})

elements.findInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault()
    api?.find(elements.findInput.value, { forward: !event.shiftKey, findNext: true })
  } else if (event.key === 'Escape') {
    event.preventDefault()
    closeFind()
  }
})

elements.findButton.addEventListener('click', () => (state.findOpen ? closeFind() : openFind()))
elements.findClose.addEventListener('click', closeFind)
elements.findNext.addEventListener('click', () => {
  if (elements.findInput.value.length > 0) api?.find(elements.findInput.value, { forward: true, findNext: true })
})
elements.findPrev.addEventListener('click', () => {
  if (elements.findInput.value.length > 0) api?.find(elements.findInput.value, { forward: false, findNext: true })
})

/* ── Zoom ────────────────────────────────────────────────────────────────── */

function applyZoom(next) {
  state.zoom = Math.min(3, Math.max(0.5, Math.round(next * 100) / 100))
  elements.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`
  api?.setZoom(state.zoom)
  positionRecentMenu()
}

/* ── Recent files ────────────────────────────────────────────────────────── */

let recentOpen = false

/** Keep the popover anchored to its button; called after opening and on resize. */
function positionRecentMenu() {
  if (!recentOpen) return
  const anchor = elements.recent.getBoundingClientRect()
  const width = elements.recentMenu.offsetWidth
  const height = elements.recentMenu.offsetHeight
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))
  const top = Math.max(8, Math.min(anchor.bottom + 6, window.innerHeight - height - 8))
  elements.recentMenu.style.left = `${Math.round(left)}px`
  elements.recentMenu.style.top = `${Math.round(top)}px`
}

async function toggleRecent() {
  if (recentOpen) {
    closeRecent()
    return
  }
  recentOpen = true
  elements.recent.setAttribute('aria-expanded', 'true')
  const items = await api?.recent() ?? []
  renderRecent(items)

  // Show first, then measure, so the menu can be clamped inside the window.
  elements.recentMenu.hidden = false
  positionRecentMenu()
}

function closeRecent() {
  recentOpen = false
  elements.recent.setAttribute('aria-expanded', 'false')
  elements.recentMenu.hidden = true
}

const RECENT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h7l4.5 4.5v12a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M13.5 3.5V8H18"/></svg>'

function renderRecent(items) {
  elements.recentMenu.replaceChildren()
  const head = document.createElement('div')
  head.className = 'recent-head'
  const title = document.createElement('span')
  title.className = 'recent-title'
  title.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/></svg>'
  title.append(document.createTextNode('最近打开'))
  const clear = document.createElement('button')
  clear.type = 'button'
  clear.className = 'recent-clear'
  clear.textContent = '清除'
  clear.addEventListener('click', async () => {
    await api?.clearRecent()
    renderRecent([])
    positionRecentMenu()
  })
  head.append(title, clear)
  elements.recentMenu.append(head)

  if (items.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'recent-empty'
    empty.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h7l4.5 4.5v12a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M13.5 3.5V8H18"/></svg><span>还没有打开过文件</span>'
    elements.recentMenu.append(empty)
    return
  }

  for (const item of items) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'recent-item'
    button.setAttribute('role', 'menuitem')
    // The full path is the tooltip, so truncation never hides where the file is.
    button.title = item.path
    const icon = document.createElement('span')
    icon.className = 'recent-icon'
    icon.innerHTML = RECENT_ICON
    const text = document.createElement('span')
    text.className = 'recent-text'
    const name = document.createElement('span')
    name.className = 'recent-name'
    name.textContent = item.name
    const dir = document.createElement('span')
    dir.className = 'recent-dir'
    dir.textContent = item.dir
    text.append(name, dir)
    button.append(icon, text)
    button.addEventListener('click', () => {
      closeRecent()
      void openDocument(item.path)
    })
    elements.recentMenu.append(button)
  }
}

/* ── Toolbar wiring ──────────────────────────────────────────────────────── */

async function openDialog() {
  const chosen = await api?.openDialog()
  if (chosen) await openDocument(chosen)
}

elements.open.addEventListener('click', openDialog)
elements.newTab.addEventListener('click', openDialog)
elements.emptyOpen.addEventListener('click', openDialog)
elements.recent.addEventListener('click', () => void toggleRecent())
elements.themeButton.addEventListener('click', cycleTheme)
elements.zoomIn.addEventListener('click', () => applyZoom(state.zoom + 0.1))
elements.zoomOut.addEventListener('click', () => applyZoom(state.zoom - 0.1))
elements.zoomLabel.addEventListener('click', () => applyZoom(1))
elements.railHide.addEventListener('click', () => {
  setCollapsed(true)
  showToast('目录已收起，可用右上角「目录」重新打开')
})
elements.pin.addEventListener('click', () => {
  setCollapsed(false)
  closePopover()
})
elements.chip.addEventListener('click', togglePopover)
elements.outlineButton.addEventListener('click', () => {
  const wide = window.innerWidth - PAGE_GUTTER - (RAIL_WIDTH + RAIL_GAP) >= NARROW_PANE
  if (wide && !state.collapsed) setCollapsed(true)
  else if (wide && state.collapsed) setCollapsed(false)
  else togglePopover()
})

elements.outlineList.addEventListener('click', event => {
  const item = event.target.closest('.outline-item')
  if (item === null) return
  jumpTo(Number(item.dataset.index))
})
elements.popoverList.addEventListener('click', event => {
  const item = event.target.closest('.outline-item')
  if (item === null) return
  closePopover()
  jumpTo(Number(item.dataset.index))
})

document.addEventListener('click', event => {
  if (!recentOpen) return
  if (elements.recentMenu.contains(event.target) || elements.recent.contains(event.target)) return
  closeRecent()
})

document.addEventListener('mousedown', event => {
  if (elements.popover.hidden) return
  if (elements.popover.contains(event.target) || elements.chip.contains(event.target)) return
  closePopover()
})

/* ── Content interactions ────────────────────────────────────────────────── */

elements.content.addEventListener('click', event => {
  const copy = event.target.closest('[data-copy]')
  if (copy !== null) {
    void copyCode(copy)
    return
  }
  const picture = event.target.closest('img')
  if (picture !== null && picture.src.length > 0) {
    event.preventDefault()
    openImageLightbox(picture.src, picture.alt)
    return
  }
  const anchor = event.target.closest('a[href]')
  if (anchor === null) return
  const href = anchor.getAttribute('href') ?? ''
  if (href.startsWith('#')) {
    event.preventDefault()
    const id = decodeURIComponent(href.slice(1))
    const pane = activeTab()?.pane ?? elements.content
    const target = pane.querySelector(`[id="${CSS.escape(id)}"]`)
    target?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' })
    return
  }
  event.preventDefault()
  void openLink(href)
})

async function copyCode(button) {
  const block = button.closest('.code-block')
  const code = block?.querySelector('code')?.textContent ?? ''
  let ok = false
  try {
    await navigator.clipboard.writeText(code)
    ok = true
  } catch {
    const area = document.createElement('textarea')
    area.value = code
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    area.remove()
  }
  if (!ok) {
    showToast('复制失败，请手动选择代码')
    return
  }
  button.dataset.done = ''
  button.textContent = '已复制'
  window.setTimeout(() => {
    delete button.dataset.done
    button.textContent = '复制'
  }, 1400)
}

let closeImageLightbox = null

/**
 * Show one image full-window on a dimmed backdrop.
 * @param src - already-resolved image URL.
 * @param alt - alternative text, used as the dialog label.
 */
function openImageLightbox(src, alt) {
  closeImageLightbox?.()
  const layer = document.createElement('div')
  layer.className = 'lightbox'
  layer.dataset.kind = 'image'
  layer.setAttribute('role', 'dialog')
  layer.setAttribute('aria-modal', 'true')
  layer.setAttribute('aria-label', alt || '图片预览')
  const panel = document.createElement('div')
  panel.className = 'lightbox-panel'
  const body = document.createElement('div')
  body.className = 'lightbox-body'
  const image = document.createElement('img')
  image.src = src
  image.alt = alt || ''
  body.append(image)
  panel.append(body)
  layer.append(panel)

  const close = () => {
    window.removeEventListener('keydown', onKeyDown, true)
    layer.remove()
    if (closeImageLightbox === close) closeImageLightbox = null
  }
  const onKeyDown = event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }
  window.addEventListener('keydown', onKeyDown, true)
  layer.addEventListener('mousedown', event => {
    if (event.target === layer || event.target === body) close()
  })
  closeImageLightbox = close
  document.body.append(layer)
}

/** Resolve an authored link against the document folder. */
function resolveLocal(href) {
  const decoded = (() => {
    try {
      return decodeURIComponent(href)
    } catch {
      return href
    }
  })()
  const withoutSuffix = decoded.replace(/[?#].*$/u, '')
  if (/^[a-zA-Z]:[\\/]/u.test(withoutSuffix) || /^\\\\/u.test(withoutSuffix)) return withoutSuffix.replace(/\//gu, '\\')
  if (state.dir.length === 0) return null
  return `${state.dir.replace(/[\\/]+$/u, '')}\\${withoutSuffix.replace(/^[\\/]+/u, '')}`.replace(/\//gu, '\\')
}

async function openLink(href) {
  if (/^(?:https?|mailto):/iu.test(href)) {
    await api?.openExternal(href)
    return
  }
  if (/^[a-z][a-z0-9+.-]*:/iu.test(href)) {
    showToast('这个链接协议无法在查看器里打开')
    return
  }
  const target = resolveLocal(href)
  if (target === null) return
  if (/\.(?:md|markdown|mdown|mkd)$/iu.test(target)) {
    await openDocument(target)
    return
  }
  const opened = await api?.openPath(target)
  if (opened === false) showToast(`无法打开：${target}`)
}

/* ── Keyboard ────────────────────────────────────────────────────────────── */

window.addEventListener('keydown', event => {
  const mod = event.ctrlKey || event.metaKey
  if (event.key === 'Escape') {
    if (!elements.popover.hidden) {
      closePopover()
      return
    }
    if (recentOpen) {
      closeRecent()
      return
    }
    if (state.findOpen) {
      closeFind()
      return
    }
    return
  }
  if (!mod) return
  const key = event.key.toLowerCase()
  // While an overlay is open, zoom keys belong to it (the diagram lightbox has
  // its own handler; an image overlay simply ignores them).
  if (document.querySelector('.lightbox') !== null && ['=', '+', '-', '0'].includes(key)) {
    event.preventDefault()
    return
  }
  if (event.shiftKey && key === 'o') {
    event.preventDefault()
    elements.outlineButton.click()
  } else if (key === 'tab') {
    event.preventDefault()
    cycleTab(event.shiftKey ? -1 : 1)
  } else if (key === 'w') {
    event.preventDefault()
    if (state.activeId !== null) closeTab(state.activeId)
  } else if (/^[1-9]$/u.test(key)) {
    event.preventDefault()
    const index = key === '9' ? state.tabs.length - 1 : Number(key) - 1
    if (state.tabs[index] !== undefined) activateTab(state.tabs[index].id)
  } else if (key === 'o') {
    event.preventDefault()
    void openDialog()
  } else if (key === 'f') {
    event.preventDefault()
    openFind()
  } else if (key === '=' || key === '+') {
    event.preventDefault()
    applyZoom(state.zoom + 0.1)
  } else if (key === '-') {
    event.preventDefault()
    applyZoom(state.zoom - 0.1)
  } else if (key === '0') {
    event.preventDefault()
    applyZoom(1)
  } else if (key === 'r') {
    event.preventDefault()
    if (state.path.length > 0) void reloadTab(activeTab())
  }
})

// Ctrl + wheel zooms the whole window, matching the toolbar buttons.
window.addEventListener('wheel', event => {
  if (!event.ctrlKey && !event.metaKey) return
  // An open overlay owns the gesture: the diagram lightbox zooms itself, and an
  // image overlay should not resize the window behind it.
  if (event.defaultPrevented) return
  if (document.querySelector('.lightbox') !== null) return
  event.preventDefault()
  applyZoom(state.zoom + (event.deltaY < 0 ? 0.1 : -0.1))
}, { passive: false })

/* ── Drag and drop ───────────────────────────────────────────────────────── */

let dragDepth = 0

window.addEventListener('dragenter', event => {
  event.preventDefault()
  dragDepth += 1
  document.body.dataset.dragging = ''
})

window.addEventListener('dragover', event => {
  event.preventDefault()
})

window.addEventListener('dragleave', event => {
  event.preventDefault()
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) delete document.body.dataset.dragging
})

window.addEventListener('drop', event => {
  event.preventDefault()
  dragDepth = 0
  delete document.body.dataset.dragging
  const file = event.dataTransfer?.files?.[0]
  if (file === undefined) return
  const path = api?.pathForFile(file) ?? ''
  if (path.length === 0) {
    showToast('无法读取拖入文件的路径')
    return
  }
  void openDocument(path)
})

/* ── Main-process events ─────────────────────────────────────────────────── */

api?.onOpenFile(path => {
  void openDocument(path)
})

api?.onFileChanged(changedPath => {
  const tab = state.tabs.find(candidate => candidate.path.toLowerCase() === String(changedPath).toLowerCase())
  if (tab === undefined) return
  showToast(`${tab.name} 已在磁盘上修改`, { label: '重新加载', run: () => void reloadTab(tab) })
})

api?.onFindResult(result => {
  if (!state.findOpen) return
  const matches = Number(result?.matches ?? 0)
  const active = Number(result?.activeMatchOrdinal ?? 0)
  elements.findCount.textContent = matches === 0 ? '无结果' : `${active}/${matches}`
})

/* ── Start-up ────────────────────────────────────────────────────────────── */

/** Fade the boot screen out; called once the first document (or empty state) is ready. */
function dismissBoot() {
  const boot = document.getElementById('boot')
  if (boot === null) return
  boot.classList.add('boot-done')
  window.setTimeout(() => boot.remove(), 220)
}

async function start() {
  try {
    const info = await api?.appInfo()
    state.mica = Boolean(info?.mica)
  } catch {
    state.mica = false
  }
  // `?theme=light|dark` forces a scheme for screenshots without persisting it.
  const forced = new URLSearchParams(window.location.search).get('theme')
  if (forced === 'light' || forced === 'dark') state.theme = forced
  applyTheme()
  applyZoom(1)
  const initial = await api?.initialFile()
  if (initial) await openDocument(initial)
  else showEmpty()
  dismissBoot()
  // Warm the lazy Mermaid bundle once the window has settled.
  const idle = window.requestIdleCallback ?? (callback => window.setTimeout(callback, 1200))
  idle(() => preloadMermaid())
}

void start()
