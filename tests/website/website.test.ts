import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { captureStrings } from '../../utils/ui-text/strings-capture'
import { getLandingCopy } from '../../website/lib/copy'
import { STORE_URL } from '../../website/components/landing/links'

/**
 * Things about the website that only show up in a browser, and that came back more than once. A type check and the
 * page's own tests cannot see them; each of these was found by clicking through the site.
 */

const root = resolve(__dirname, '../..')
const site = join(root, 'website')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

function walk(dir: string, extensions: string[]): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return walk(path, extensions)
    return extensions.some(extension => name.endsWith(extension)) ? [path] : []
  })
}

/** Everything the site is built from: code, styles, copy and the static pages. */
const sources = ['app', 'components', 'i18n', 'lib', 'public'].flatMap(dir => walk(join(site, dir), ['.css', '.html', '.json', '.ts', '.tsx', '.txt']))

describe('the on-device translation example', () => {
  it.each(['zh-CN', 'en'])('uses the extension menu and language labels in %s', locale => {
    const lang = locale === 'zh-CN' ? 'zh' : 'en'
    const { ui, ways } = getLandingCopy(locale)
    for (const action of ['clip', 'screenshot', 'translate'] as const) {
      expect(ui.menu[action]).toBe(captureStrings[`menu.${action}`][lang])
      expect(ui.menu[`${action}Hint`]).toBe(captureStrings[`menu.${action}.hint`][lang])
    }
    expect(ways.translation).toMatchObject({
      local: captureStrings['translation.local'][lang],
      copy: captureStrings['translation.copy'][lang],
      from: captureStrings[lang === 'zh' ? 'translation.en' : 'translation.zh'][lang],
      to: captureStrings[`translation.${lang}`][lang],
    })
    expect(ways.translation.sentence).toMatch(lang === 'zh' ? /重试|再试/ : /trying again/)
  })
})

describe('links inside the site', () => {
  // A production origin written into a link sends a visitor on localhost, a deploy preview or a branch to the live site,
  // which may still serve an older page: the terms of service looked "not updated" because the privacy page linked to
  // it by absolute URL. Links are paths. What crawlers read is the only place an origin belongs: the canonical links,
  // the one constant behind metadataBase and the sitemap, and the Sitemap line of robots.txt.
  it('never hard-codes the production origin, except where crawlers read it', () => {
    const offenders = sources.flatMap(file =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, index) =>
          // The anchors keep this a line test; CodeQL otherwise reads the hostname as an unanchored URL check.
          /^.*annhub\.org.*$/i.test(line) && !/rel="canonical"|^export const SITE_ORIGIN = |^Sitemap: /.test(line)
            ? [`${relative(root, file)}:${index + 1}  ${line.trim().slice(0, 120)}`]
            : [],
        ),
    )
    expect(offenders).toEqual([])
  })

  it('links the two legal pages to each other and to the home page by path', () => {
    const privacy = read('website/public/privacy-policy.html')
    const terms = read('website/public/terms-of-service.html')
    for (const page of [privacy, terms]) expect(page).toContain('<a href="/">Home</a>')
    expect(privacy).toContain('<a href="/terms-of-service.html">')
    expect(terms).toContain('<a href="/privacy-policy.html">')
  })

  it('keeps canonical addresses absolute', () => {
    expect(read('website/public/privacy-policy.html')).toContain('<link rel="canonical" href="https://annhub.org/privacy-policy.html">')
    expect(read('website/public/terms-of-service.html')).toContain('<link rel="canonical" href="https://annhub.org/terms-of-service.html">')
    expect(read('website/lib/site.ts')).toContain("export const SITE_ORIGIN = 'https://annhub.org'")
    expect(read('website/app/[locale]/layout.tsx')).toContain('metadataBase: new URL(SITE_ORIGIN)')
  })
})

describe('the install entry', () => {
  // The site, both READMEs and the product docs send people to one store listing. A second address, or one with tracking
  // parameters, is a link the docs did not ask for (docs/product/website.md §4).
  const storeAddresses = (file: string) => readFileSync(file, 'utf8').match(/https:\/\/chromewebstore\.google\.com[^\s)"'`]*/g) ?? []

  it('is the listing in the product docs, with no parameters', () => {
    const id = /扩展 ID `([a-p]{32})`/.exec(read('docs/product/permissions.md'))?.[1]
    expect(STORE_URL).toBe(`https://chromewebstore.google.com/detail/${id}`)
    const url = new URL(STORE_URL)
    expect(url.search + url.hash).toBe('')
  })

  it('is the only store address in the site, the READMEs and the product docs', () => {
    const files = [...sources, join(root, 'README.md'), join(root, 'README.zh-CN.md'), join(root, 'docs/product/permissions.md')]
    expect([...new Set(files.flatMap(storeAddresses))]).toEqual([STORE_URL])
  })

  it('is written once in the site', () => {
    const writes = sources.flatMap(file => storeAddresses(file).map(() => relative(root, file)))
    expect(writes).toEqual(['website/components/landing/links.ts'])
  })
})

describe('scrolling', () => {
  it('tells Next.js about the smooth scroll, so changing the language does not animate a scroll up the page', () => {
    // With the attribute Next turns smooth scrolling off while it swaps pages and leaves it on for in-page anchors.
    // Without it the new page opens wherever the old one was scrolled and then glides to the top for about a second.
    const smooth = /scroll-behavior:\s*smooth/.test(read('website/app/[locale]/globals.css'))
    expect(read('website/app/[locale]/layout.tsx').includes('data-scroll-behavior="smooth"')).toBe(smooth)
  })
})

describe('hover and focus states in the product replicas', () => {
  // The replicas come from a design file whose rows show a hovered state as a fixed class (`.hov`). A real :hover that
  // reveals something with `display` makes a new column appear, the text re-wraps and the row, with every row below it,
  // changes height under the pointer. A hover or focus rule may repaint an element; it may not change its box.
  const PAINT_ONLY = new Set([
    'background',
    'background-color',
    'border-color',
    'box-shadow',
    'color',
    'cursor',
    'opacity',
    'outline',
    'outline-color',
    'outline-offset',
    'text-decoration',
    'transform',
    'visibility',
  ])

  it('only change how an element is painted, never its box', () => {
    const offenders: string[] = []
    for (const file of walk(join(site, 'components'), ['.css'])) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const [, selector = '', body = ''] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/:(hover|focus|focus-visible|focus-within|active)\b/.test(selector)) continue
        for (const declaration of body.split(';')) {
          const property = declaration.split(':')[0]!.trim()
          if (property && !PAINT_ONLY.has(property)) offenders.push(`${relative(root, file)}: ${selector.trim().replace(/\s+/g, ' ')} { ${property} }`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
