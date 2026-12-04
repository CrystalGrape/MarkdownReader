/**
 * Outline parsing: which headings a Markdown document offers, and how one of
 * them is found again among the rendered heading elements.
 *
 * The rules are carried over unchanged from the DSH markdown viewer plugin, so a
 * document gets the same outline in both viewers: headings come from the source
 * (not the rendered tree), fenced code never contributes headings, and each row is
 * later paired with its rendered element by text — which also covers headings the
 * parser cannot see (inside blockquotes or raw HTML).
 *
 * Nothing here touches the DOM beyond reading an element's text, so the rules
 * stay testable outside a browser.
 */

/** An ATX heading: up to three spaces, one to six `#`, a space, then the text.
 *  Closing `#`s only count when whitespace separates them from the text, so
 *  `## C#` keeps its `#`. */
const ATX_HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/u
/** A fenced-code opening or closing line; fences never contribute headings. */
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/u
/** Outline depth kept from the source; deeper headings stay in the body only. */
export const OUTLINE_DEPTH = 3

/**
 * Strip the inline Markdown from one heading's text so the outline reads as plain words.
 * Single underscores survive so `my_file` keeps its name; double emphasis does not.
 * A backslash-escaped delimiter is literal text, so unescaping happens last and
 * emphasis removal skips escaped characters.
 * @param source - heading text after the `#` run.
 * @returns the visible wording.
 */
export function plainInline(source) {
  return source
    .replace(/!\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/gu, '$1')
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/gu, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/gu, '$1')
    .replace(/`+([^`]*)`+/gu, '$1')
    .replace(/<[^>]*>/gu, '')
    .replace(/(?<!\\)(?:\*\*|__|~~|\*)/gu, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!])/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim()
}

/**
 * Read the headings a document offers, in document order. Fenced code blocks are
 * skipped so a `#` comment inside a shell sample is not mistaken for a section.
 * @param markdown - document body without frontmatter.
 * @returns one entry per ATX heading, with its level and plain text.
 */
export function collectHeadings(markdown) {
  const headings = []
  let fence = null
  for (const line of markdown.split(/\r?\n/u)) {
    const fenceLine = FENCE_LINE.exec(line)
    if (fenceLine !== null) {
      const marker = fenceLine[1]
      if (fence === null) fence = { character: marker[0], size: marker.length }
      else if (marker[0] === fence.character && marker.length >= fence.size) fence = null
      continue
    }
    if (fence !== null) continue
    const match = ATX_HEADING.exec(line)
    if (match === null) continue
    const text = plainInline(match[2])
    if (text.length === 0) continue
    headings.push({ level: match[1].length, text })
  }
  return headings
}

/**
 * Turn parsed headings into outline rows, dropping levels the outline omits and
 * shifting the shallowest kept level to zero indent so a document that starts at
 * `##` still reads as a flat list.
 * @param headings - every parsed heading.
 * @returns rows with the text and the indent level the list renders.
 */
export function outlineRows(headings) {
  const kept = headings.filter(heading => heading.level <= OUTLINE_DEPTH)
  if (kept.length === 0) return []
  const base = Math.min(...kept.map(heading => heading.level))
  return kept.map(heading => ({ text: heading.text, level: heading.level - base }))
}

/** Collapse one element's text the same way the parser collapses a heading's. */
function nodeText(node) {
  return (node.textContent ?? '').replace(/\s+/gu, ' ').trim()
}

/**
 * Pair every outline row with the rendered heading it names. Both sides are in
 * document order, so one forward cursor over the rendered headings matches the
 * common case in linear time; a row whose text is missing falls back to the next
 * unconsumed heading so a click still lands somewhere sensible.
 * @param content - the element holding the rendered Markdown.
 * @param rows - outline rows in document order.
 * @returns one element per row, or `null` when the body has no heading left.
 */
export function pairHeadings(content, rows) {
  const nodes = Array.from(content.querySelectorAll('h1, h2, h3'))
  const paired = []
  let cursor = 0
  for (const row of rows) {
    let found = -1
    for (let index = cursor; index < nodes.length; index += 1) {
      if (nodeText(nodes[index]) === row.text) {
        found = index
        break
      }
    }
    if (found === -1) found = cursor
    paired.push(nodes[found] ?? null)
    if (found < nodes.length) cursor = found + 1
  }
  return paired
}
