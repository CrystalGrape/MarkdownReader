/**
 * Markdown rendering for the standalone viewer.
 *
 * The pipeline mirrors what the DSH plugin showed: GFM (tables, task lists,
 * autolinks), footnotes, KaTeX for math, frontmatter as a key/value block,
 * `mermaid` fences kept as placeholders for the diagram layer, and every other
 * fence highlighted and wrapped with a copy bar. Rendering is synchronous; the
 * diagram layer upgrades placeholders afterwards.
 *
 * Relative images are rewritten to the `mdview://` protocol, because a page on
 * `file://` cannot read arbitrary files on disk: the main process serves the bytes.
 */
import { Marked } from 'marked'
import markedFootnote from 'marked-footnote'
import markedKatex from 'marked-katex-extension'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/common'
import katex from 'katex'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { collectHeadings, outlineRows, plainInline } from './outline.js'

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)??(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Escape one string for use as HTML text or a quoted attribute value. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/gu, character => HTML_ESCAPES[character])
}

/**
 * Split a leading YAML frontmatter block from Markdown text without parsing its YAML.
 * @param text - Markdown source; an unterminated block is not frontmatter.
 * @returns the frontmatter source and remaining body, or `null` when there is none.
 */
export function splitFrontmatter(text) {
  const match = FRONTMATTER.exec(text)
  if (match === null) return null
  return { source: match[1] ?? '', body: text.slice(match[0].length) }
}

/** A path that starts at a drive letter or a UNC share, not relative to the document. */
function isAbsolutePath(value) {
  return /^[a-zA-Z]:[\\/]/u.test(value) || /^\\\\/u.test(value)
}

/** Turn an absolute local path into the URL the main process serves. */
export function localFileUrl(absolutePath) {
  return `mdview://local/?path=${encodeURIComponent(absolutePath)}`
}

/**
 * Resolve one authored URL against the document's folder.
 * @param href - URL or path exactly as written in the Markdown.
 * @param baseDir - folder of the open document, in Windows form.
 * @returns a URL the renderer can load, or the original value when it needs no rewrite.
 */
export function resolveAssetUrl(href, baseDir) {
  const value = String(href ?? '').trim()
  if (value.length === 0 || value.startsWith('#')) return value
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(value)) {
    // http(s), data:, mailto: and already-served mdview:// URLs pass through;
    // a stray file: URL is re-served so the sandboxed page may still show it.
    if (/^file:/iu.test(value)) {
      try {
        return localFileUrl(decodeURIComponent(new URL(value).pathname.replace(/^\//u, '')))
      } catch {
        return value
      }
    }
    return value
  }
  const decoded = (() => {
    try {
      return decodeURIComponent(value)
    } catch {
      return value
    }
  })()
  const withoutSuffix = decoded.replace(/[?#].*$/u, '')
  let absolute
  if (isAbsolutePath(withoutSuffix)) absolute = withoutSuffix
  else if (baseDir.length > 0) absolute = `${baseDir.replace(/[\\/]+$/u, '')}\\${withoutSuffix.replace(/^[\\/]+/u, '')}`
  else return value
  return localFileUrl(absolute.replace(/\//gu, '\\'))
}

let slugger = new Map()

/** Lower-case, punctuation-free anchor id, kept unique within one document. */
function headingId(text) {
  const base = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/[\s_]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-|-$/gu, '') || 'section'
  const seen = slugger.get(base) ?? 0
  slugger.set(base, seen + 1)
  return seen === 0 ? base : `${base}-${seen + 1}`
}

/** Decode the few entities marked emits, for reading a heading's plain text. */
function textOfHtml(html) {
  return html
    .replace(/<[^>]*>/gu, '')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&amp;/gu, '&')
}

/** Build the marked instance once; the document folder is swapped per render. */
let baseDir = ''

const marked = new Marked({ gfm: true, breaks: false, pedantic: false })
marked.use(markedFootnote())
marked.use(markedKatex({ throwOnError: false, strict: 'ignore', output: 'html', displayMode: false }))
marked.use({
  renderer: {
    heading(token) {
      const inner = this.parser.parseInline(token.tokens)
      const text = plainInline(textOfHtml(inner))
      const id = headingId(text)
      return `<h${token.depth} id="${escapeHtml(id)}">${inner}</h${token.depth}>\n`
    },
    code(token) {
      const raw = token.text ?? ''
      const language = (token.lang ?? '').trim().split(/\s+/u)[0].toLowerCase()
      if (language === 'mermaid') {
        return `<div class="mermaid-block" data-mermaid=""><pre class="mermaid-fallback"><code>${escapeHtml(raw)}</code></pre></div>\n`
      }
      if (language === 'math' || language === 'katex') {
        try {
          const rendered = katex.renderToString(raw, { displayMode: true, throwOnError: false, strict: 'ignore' })
          return `<div class="math-block">${rendered}</div>\n`
        } catch {
          return `<pre class="math-source"><code>${escapeHtml(raw)}</code></pre>\n`
        }
      }
      const known = language.length > 0 && hljs.getLanguage(language) !== undefined
      const body = known
        ? hljs.highlight(raw, { language, ignoreIllegals: true }).value
        : escapeHtml(raw)
      const label = escapeHtml(language.length > 0 ? language : 'text')
      return [
        `<div class="code-block"${language.length > 0 ? ` data-lang="${escapeHtml(language)}"` : ''}>`,
        `<div class="code-bar"><span class="code-lang">${label}</span>`,
        '<button type="button" class="code-copy" data-copy="1" title="复制代码" aria-label="复制代码">复制</button></div>',
        `<pre class="code-pre"><code class="hljs${known ? ` language-${escapeHtml(language)}` : ''}">${body}</code></pre>`,
        '</div>\n',
      ].join('')
    },
    image(token) {
      const source = resolveAssetUrl(token.href, baseDir)
      const title = token.title === null || token.title === undefined
        ? ''
        : ` title="${escapeHtml(token.title)}"`
      return `<img src="${escapeHtml(source)}" alt="${escapeHtml(token.text ?? '')}"${title} loading="lazy">`
    },
  },
})

const purify = DOMPurify(window)
const URI = /^(?:(?:https?|mailto|tel|data|mdview):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/iu

/** Sanitise rendered Markdown: scripts and inline <style> go, data-* hooks stay.
 *  Inline `style` attributes are kept because KaTeX lays fractions and scripts out
 *  with them; the page CSP still restricts scripts and remote subresources. */
function sanitize(html) {
  return purify.sanitize(html, {
    ADD_ATTR: ['target'],
    ALLOWED_URI_REGEXP: URI,
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick'],
  })
}

/** Render one YAML value for the frontmatter block: scalars inline, structures as YAML. */
function frontmatterValueHtml(value) {
  if (value === null || value === undefined) return '<span class="fm-empty">—</span>'
  if (typeof value === 'string') {
    const text = value.trim()
    if (text.length === 0) return '<span class="fm-empty">—</span>'
    return escapeHtml(text)
  }
  if (typeof value === 'number' || typeof value === 'boolean') return escapeHtml(String(value))
  const dumped = stringifyYaml(value, { lineWidth: 0 }).trimEnd()
  return `<pre class="fm-block">${escapeHtml(dumped)}</pre>`
}

/**
 * Render the frontmatter block, or its source when the YAML does not parse.
 * @param source - YAML between the fences.
 * @returns the block's HTML; empty string when there is nothing to show.
 */
export function renderFrontmatter(source) {
  if (source.trim().length === 0) return ''
  let parsed
  try {
    parsed = parseYaml(source)
  } catch {
    return `<div class="frontmatter"><pre class="fm-source">${escapeHtml(source)}</pre></div>`
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return `<div class="frontmatter"><pre class="fm-source">${escapeHtml(source)}</pre></div>`
  }
  const entries = Object.entries(parsed)
  if (entries.length === 0) return ''
  const rows = entries.map(([key, value]) => {
    const block = value !== null && typeof value === 'object'
    return `<div class="fm-row${block ? ' fm-row-block' : ''}">`
      + `<span class="fm-key">${escapeHtml(key)}</span>`
      + `<span class="fm-value">${frontmatterValueHtml(value)}</span></div>`
  })
  return `<div class="frontmatter"><div class="fm-fields">${rows.join('')}</div></div>`
}

/**
 * Render a whole document.
 * @param text - file contents.
 * @param options - `baseDir` is the document's folder, used for relative assets.
 * @returns sanitised body HTML, frontmatter HTML and the outline rows.
 */
export function renderDocument(text, options = {}) {
  baseDir = typeof options.baseDir === 'string' ? options.baseDir : ''
  const source = text.replace(/^\uFEFF/u, '')
  const split = splitFrontmatter(source)
  const body = split === null ? source : split.body
  slugger = new Map()
  let html
  try {
    html = sanitize(marked.parse(body, { async: false }))
  } catch (error) {
    html = `<pre class="render-failure">${escapeHtml(text)}</pre>`
    console.debug('[markdown-viewer] render failed', error)
  }
  return {
    html,
    rows: outlineRows(collectHeadings(body)),
    frontmatterHtml: split === null ? '' : renderFrontmatter(split.source),
  }
}
