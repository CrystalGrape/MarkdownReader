/**
 * Unit tests for the outline rules carried over from the DSH plugin: heading
 * discovery, inline stripping, depth normalisation and pairing with rendered
 * headings.
 *
 * The pairing tests use a minimal stand-in for the DOM element instead of jsdom:
 * `pairHeadings` only calls `querySelectorAll` and reads `textContent`.
 *
 * Run with: node scripts/test/outline.test.mjs
 */
import assert from 'node:assert/strict'
import { collectHeadings, outlineRows, pairHeadings, plainInline } from '../../src/renderer/outline.js'

let failures = 0

function test(name, run) {
  try {
    run()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures += 1
    console.error(`FAIL ${name}\n${error.message}`)
  }
}

/** Build the tiny slice of the DOM that `pairHeadings` touches. */
function fakeContent(headings) {
  const nodes = headings.map(heading => ({
    tagName: heading.tag.toUpperCase(),
    textContent: heading.text,
  }))
  return { querySelectorAll: () => nodes, nodes }
}

const SAMPLE = `# Getting started

Intro text.

## Install \`dsh\` cli

\`\`\`sh
# this is a shell comment, not a heading
npm i -g @deepseek-ai/dsh
\`\`\`

### Configure **the** profile

~~~md
## fenced with tildes is not a heading
~~~

## Jump to [the docs](https://example.com/docs "title")

#### Deeper than the outline

## Trailing hashes ##

#nospace is not a heading

    ### indented code is not a heading
`

test('collectHeadings reads ATX headings in order and skips code', () => {
  const headings = collectHeadings(SAMPLE)
  assert.deepEqual(headings.map(heading => [heading.level, heading.text]), [
    [1, 'Getting started'],
    [2, 'Install dsh cli'],
    [3, 'Configure the profile'],
    [2, 'Jump to the docs'],
    [4, 'Deeper than the outline'],
    [2, 'Trailing hashes'],
  ])
})

test('outlineRows keeps depth three and normalises the base level', () => {
  const rows = outlineRows(collectHeadings(SAMPLE))
  assert.deepEqual(rows, [
    { text: 'Getting started', level: 0 },
    { text: 'Install dsh cli', level: 1 },
    { text: 'Configure the profile', level: 2 },
    { text: 'Jump to the docs', level: 1 },
    { text: 'Trailing hashes', level: 1 },
  ])
})

test('outlineRows starts flat when the document begins at level two', () => {
  const rows = outlineRows(collectHeadings('## Only\ntext\n### Under\n'))
  assert.deepEqual(rows, [
    { text: 'Only', level: 0 },
    { text: 'Under', level: 1 },
  ])
})

test('outlineRows ignores documents without headings', () => {
  assert.deepEqual(outlineRows(collectHeadings('just text\n\nmore\n')), [])
})

test('plainInline flattens links, images, emphasis and code spans', () => {
  assert.equal(plainInline('[a **b**](u) and ![i](p) and `c` and _d_'), 'a b and i and c and _d_')
  assert.equal(plainInline('my_file_name stays'), 'my_file_name stays')
  assert.equal(plainInline('a <b>tag</b> here'), 'a tag here')
  assert.equal(plainInline('escaped \\*star\\*'), 'escaped *star*')
})

test('collectHeadings keeps a trailing # that belongs to the text', () => {
  const headings = collectHeadings('## C#\n\n## Closing ##\n')
  assert.deepEqual(headings.map(heading => heading.text), ['C#', 'Closing'])
})

test('pairHeadings matches by text and skips headings the parser missed', () => {
  const content = fakeContent([
    { tag: 'h1', text: 'Alpha' },
    { tag: 'h2', text: 'Quoted' },
    { tag: 'h2', text: 'Beta' },
    { tag: 'h3', text: 'Beta' },
  ])
  const rows = [{ text: 'Alpha', level: 0 }, { text: 'Beta', level: 1 }, { text: 'Beta', level: 2 }]
  const paired = pairHeadings(content, rows)
  assert.equal(paired.length, 3)
  assert.deepEqual(paired.map(node => node.tagName), ['H1', 'H2', 'H3'])
  assert.deepEqual(paired.map(node => node.textContent), ['Alpha', 'Beta', 'Beta'])
})

test('pairHeadings falls back to the next heading when the text changed', () => {
  const content = fakeContent([
    { tag: 'h1', text: 'Edited' },
    { tag: 'h2', text: 'Second' },
  ])
  const paired = pairHeadings(content, [{ text: 'Original', level: 0 }, { text: 'Second', level: 1 }])
  assert.deepEqual(paired.map(node => node.textContent), ['Edited', 'Second'])
})

test('pairHeadings returns null past the last rendered heading', () => {
  const content = fakeContent([{ tag: 'h1', text: 'Only' }])
  const paired = pairHeadings(content, [{ text: 'Only', level: 0 }, { text: 'Missing', level: 1 }])
  assert.equal(paired[0].textContent, 'Only')
  assert.equal(paired[1], null)
})

if (failures > 0) {
  console.error(`\n${failures} outline test(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall outline tests passed')
}
