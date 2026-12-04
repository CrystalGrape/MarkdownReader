/**
 * Mermaid diagrams: render fences to inline SVG, redraw on theme change, and open
 * a zoomable overlay on click.
 *
 * A fence that Mermaid rejects keeps its code block instead of showing an error
 * picture, which is what the plugin did as well.
 */
const ZOOM_MIN = 0.5
const ZOOM_MAX = 4
const preferReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

/** Mermaid lives in its own bundle (it costs seconds to import) and is injected
 *  the first time a diagram needs it. */
const MERMAID_SOURCE = 'mermaid.bundle.js'
let mermaid = null
let mermaidLoading = null
let desiredDark = false

let sequence = 0
let theme = 'default'

function applyMermaidConfig() {
  if (mermaid === null) return
  const fontFamily = getComputedStyle(document.body).fontFamily || 'sans-serif'
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: desiredDark ? 'dark' : 'default',
    fontFamily,
    themeVariables: desiredDark
      ? {
          primaryColor: '#1e293b',
          primaryTextColor: '#e6edf3',
          primaryBorderColor: '#475569',
          lineColor: '#64748b',
          secondaryColor: '#111827',
          tertiaryColor: '#0f172a',
          fontSize: '14px',
        }
      : {
          primaryColor: '#eef2ff',
          primaryTextColor: '#1f2328',
          primaryBorderColor: '#a5b4fc',
          lineColor: '#94a3b8',
          secondaryColor: '#f1f5f9',
          tertiaryColor: '#f8fafc',
          fontSize: '14px',
        },
    flowchart: { htmlLabels: true, curve: 'basis' },
    sequence: { useMaxWidth: true },
    gantt: { useMaxWidth: true },
  })
}

/** Warm the Mermaid bundle while the window is idle, so the first diagram is fast. */
export function preloadMermaid() {
  void loadMermaid().catch(() => {
    /* A missing bundle only costs the diagram, which stays a code block. */
  })
}

/** Load mermaid.bundle.js once; resolves with the module. */
function loadMermaid() {
  if (mermaid !== null) return Promise.resolve(mermaid)
  if (mermaidLoading !== null) return mermaidLoading
  mermaidLoading = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = MERMAID_SOURCE
    script.async = true
    script.onload = () => {
      if (window.__mdvMermaid === undefined) {
        reject(new Error('mermaid bundle did not register itself'))
        return
      }
      mermaid = window.__mdvMermaid
      applyMermaidConfig()
      resolve(mermaid)
    }
    script.onerror = () => reject(new Error(`failed to load ${MERMAID_SOURCE}`))
    document.head.append(script)
  })
  mermaidLoading.catch(() => { mermaidLoading = null })
  return mermaidLoading
}

/** Per-diagram diagnostics, readable from DevTools as `window.__mdvDiagramLog`. */
const diagramLog = []
window.__mdvDiagramLog = diagramLog

/** Reject a promise that takes too long, so one stuck diagram cannot block the page. */
function withTimeout(promise, milliseconds, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), milliseconds)
    promise.then(
      value => {
        clearTimeout(timer)
        resolve(value)
      },
      error => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** Re-apply Mermaid's theme; safe to call before the bundle has loaded. */
export function configureDiagrams(dark) {
  desiredDark = dark
  theme = dark ? 'dark' : 'default'
  applyMermaidConfig()
}
/** Read the authored size ratio from a rendered SVG's viewBox. */
function viewBoxOf(svg) {
  const match = /viewBox="([^"]+)"/u.exec(svg)
  if (match === null) return undefined
  const parts = match[1].trim().split(/[\s,]+/u).map(Number)
  if (parts.length !== 4 || parts.some(Number.isNaN)) return undefined
  const [, , width, height] = parts
  if (!(width > 0) || !(height > 0)) return undefined
  return { width, height }
}

/** Clamp one zoom factor to the supported range, rounded to whole percents. */
function clampScale(value) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100))
}

let closeLightbox = null

/**
 * Full-window diagram view with zoom controls. The SVG starts fitted to both
 * axes, so a tall diagram is not blown up past the window; buttons, Ctrl/⌘ +
 * wheel, +/− and 0 (fit) all drive the same scale.
 * @param svg - the diagram markup already shown inline.
 */
export function openDiagramLightbox(svg) {
  closeLightbox?.()
  const viewBox = viewBoxOf(svg)
  let scale = 1

  const layer = document.createElement('div')
  layer.className = 'lightbox'
  layer.setAttribute('role', 'dialog')
  layer.setAttribute('aria-modal', 'true')
  layer.setAttribute('aria-label', '图表缩放')
  layer.innerHTML = [
    '<div class="lightbox-panel">',
    '<div class="lightbox-bar">',
    '<button type="button" data-zoom-out title="缩小">−</button>',
    '<span class="lightbox-zoom" aria-live="polite">100%</span>',
    '<button type="button" data-zoom-in title="放大">＋</button>',
    '<button type="button" data-fit>适应</button>',
    '<button type="button" data-close>关闭</button>',
    '</div>',
    '<div class="lightbox-body"><div class="lightbox-canvas"></div></div>',
    '</div>',
  ].join('')

  const body = layer.querySelector('.lightbox-body')
  const canvas = layer.querySelector('.lightbox-canvas')
  const label = layer.querySelector('.lightbox-zoom')
  canvas.innerHTML = svg

  const fit = () => {
    const style = getComputedStyle(body)
    const padX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
    const padY = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0)
    let width = Math.max(0, body.clientWidth - padX)
    let height = Math.max(0, body.clientHeight - padY)
    if (viewBox !== undefined) {
      height = width * (viewBox.height / viewBox.width)
      if (height > body.clientHeight - padY) {
        height = body.clientHeight - padY
        width = height * (viewBox.width / viewBox.height)
      }
    }
    return { width, height }
  }

  let box = fit()
  const paint = () => {
    canvas.style.width = `${Math.max(0, box.width * scale)}px`
    canvas.style.height = `${Math.max(0, box.height * scale)}px`
    label.textContent = `${Math.round(scale * 100)}%`
  }

  const zoomBy = delta => {
    scale = clampScale(scale + delta)
    paint()
  }
  const reset = () => {
    scale = 1
    box = fit()
    paint()
  }

  const close = () => {
    window.removeEventListener('keydown', onKeyDown, true)
    layer.remove()
    if (closeLightbox === close) closeLightbox = null
  }
  closeLightbox = close

  const onKeyDown = event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    const target = event.target
    if (target instanceof HTMLElement && (target.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/u.test(target.tagName))) return
    if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      event.stopPropagation()
      zoomBy(0.25)
      return
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault()
      event.stopPropagation()
      zoomBy(-0.25)
      return
    }
    if (event.key === '0') {
      event.preventDefault()
      event.stopPropagation()
      reset()
    }
  }

  body.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    zoomBy(event.deltaY < 0 ? 0.1 : -0.1)
  }, { passive: false })

  layer.querySelector('[data-zoom-in]').addEventListener('click', () => zoomBy(0.25))
  layer.querySelector('[data-zoom-out]').addEventListener('click', () => zoomBy(-0.25))
  layer.querySelector('[data-fit]').addEventListener('click', reset)
  layer.querySelector('[data-close]').addEventListener('click', close)
  layer.addEventListener('mousedown', event => {
    if (event.target === layer) close()
  })
  window.addEventListener('keydown', onKeyDown, true)

  document.body.append(layer)
  paint()

  let frame = 0
  const refit = () => {
    if (frame !== 0) return
    frame = requestAnimationFrame(() => {
      frame = 0
      box = fit()
      paint()
    })
  }
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(refit)
    observer.observe(body)
    layer.addEventListener('transitionend', refit, { once: true })
  } else {
    window.addEventListener('resize', refit)
  }
  void preferReducedMotion
}

/**
 * Upgrade every mermaid placeholder under `root` to an inline SVG.
 * Rendering is sequential: Mermaid's renderer shares global state between calls.
 * @param root - element holding the rendered Markdown.
 */
export async function renderDiagrams(root) {
  const blocks = Array.from(root.querySelectorAll('[data-mermaid]'))
  for (const block of blocks) {
    await renderOne(block)
  }
}

/** Re-render already successful diagrams, e.g. after the colour scheme changed. */
export async function redrawDiagrams(root) {
  const blocks = Array.from(root.querySelectorAll('[data-mermaid][data-rendered]'))
  for (const block of blocks) await renderOne(block)
}

async function renderOne(block) {
  const source = block.dataset.mermaidSource ?? block.querySelector('.mermaid-fallback code')?.textContent ?? ''
  block.dataset.mermaidSource = source
  if (source.trim().length === 0) return
  const id = `mdv-mermaid-${sequence += 1}`
  const startedAt = performance.now()
  try {
    const api = await loadMermaid()
    const result = await withTimeout(api.render(id, source), 10000, 'mermaid render timed out')
    const svg = typeof result.svg === 'string' ? result.svg : ''
    // Mermaid leaves a temporary node behind on failure; its SVG carries the same
    // id, so clean up before the markup is inserted rather than in `finally`.
    document.getElementById(id)?.remove()
    diagramLog.push({
      id,
      ok: true,
      ms: Math.round(performance.now() - startedAt),
      type: result.diagramType,
      svgLength: svg.length,
    })
    const host = document.createElement('div')
    host.className = 'diagram'
    host.tabIndex = 0
    host.setAttribute('role', 'button')
    host.setAttribute('aria-label', '放大图表')
    host.innerHTML = svg
    block.replaceChildren(host)
    block.dataset.rendered = '1'
    block.classList.remove('mermaid-error')
    const open = () => openDiagramLightbox(svg)
    host.addEventListener('click', open)
    host.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        open()
      }
    })
  } catch (error) {
    block.classList.add('mermaid-error')
    diagramLog.push({
      id,
      ok: false,
      ms: Math.round(performance.now() - startedAt),
      message: error instanceof Error ? error.message : String(error),
    })
    console.debug('[markdown-viewer] mermaid render failed', error)
  }
}
