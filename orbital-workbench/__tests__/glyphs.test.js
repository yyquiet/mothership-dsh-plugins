import { expect, test } from 'bun:test'
import { glyphStyles } from '../src/glyphs'

test('glyph overrides stay inside the enabled plugin and never select localized labels', () => {
  const css = glyphStyles()
  const rules = css.split('\n').filter(line => line.includes('visibility: hidden'))
  expect(rules.length).toBeGreaterThan(0)
  for (const rule of rules) {
    const selector = rule.slice(0, rule.indexOf('{'))
    expect(selector.startsWith('html[data-orbital] ')).toBe(true)
    expect(selector).not.toMatch(/aria-label|\[title|\[class/)
  }
})

test('each replacement has an inline vector with a viewBox and resolvable geometry', () => {
  const css = glyphStyles()
  const replacements = css.match(/visibility: hidden/g)
  const images = Array.from(css.matchAll(/url\("data:image\/svg\+xml,([^"]+)"\)/g))
  expect(images.length).toBe(replacements.length)
  for (const [, encoded] of images) {
    const source = decodeURIComponent(encoded)
    expect(source).toMatch(/^<svg .*viewBox="0 0 \d+ \d+">.*<path [^>]*d="M.*<\/svg>$/)
    expect(source).not.toMatch(/undefined|NaN|href=|<script/)
  }
})
