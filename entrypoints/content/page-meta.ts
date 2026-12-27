/**
 * Context extraction, page metadata and permalink resolution
 * (docs/product/capture.md §4, §5). Every automatic step degrades instead of
 * blocking the save.
 */
import { CONTEXT_MAX_CHARS } from '../../core/validate'
import { normalizeHost, normalizedContains } from '../../core/normalize'
import { structuredArticleMeta } from './structured-meta'

// ── Context (capture.md §4) ─────────────────────────────────────────────

const BLOCK_ANCESTOR_SELECTOR = 'p, li, blockquote, td, th, pre, h1, h2, h3, h4, h5, h6, dt, dd, figcaption'

/**
 * The smallest context that makes the selection understandable again: the
 * containing sentence or semantic paragraph, never navigation, buttons,
 * footers or ads. Selections whose own text already exceeds the limit get
 * no context at all.
 *
 * The context's unit is the nearest BLOCK ancestor of the selection's ends
 * (capture.md §4): a triple-clicked paragraph, a selection inside bold text
 * or a link, and a cross-paragraph drag all resolve to whole blocks — never
 * to an inline element alone, never to the whole article.
 */
export function extractContext(range: Range): string | undefined {
  const selected = range.toString()
  if (selected.trim().length > CONTEXT_MAX_CHARS) return undefined

  // the smallest run of sibling blocks covering the selection's ends
  const scope = blockScopeOf(range)
  const blocks = scope ? collectBlocks(scope.parent, scope.from, scope.to) : []
  const joined = blocks.map(textOf).join(' ').replace(/\s+/g, ' ').trim()
  if (joined && normalizedContains(joined, selected)) {
    if (joined.length <= CONTEXT_MAX_CHARS) return joined
    // window around the selection when the block run itself is too long
    return windowAround(joined, selected)
  }

  // fallback: the selection's own text-bearing chain (last-resort pages)
  let container: Node | null = range.commonAncestorContainer
  for (let depth = 0; depth < 4 && container; depth++) {
    if (container.nodeType === Node.ELEMENT_NODE) {
      const text = textOf(container)
      if (text && text.length <= CONTEXT_MAX_CHARS && normalizedContains(text, selected)) {
        return text
      }
    }
    container = container.parentNode
  }
  return undefined
}

/** The direct child of the closest block ancestor on a node's chain. */
function blockChildOf(node: Node | null): Element | null {
  let el = node instanceof Element ? node : (node?.parentElement ?? null)
  while (el) {
    if (el.matches(BLOCK_ANCESTOR_SELECTOR)) return el
    el = el.parentElement
  }
  return null
}

/** The sibling block run [from, to] covering both selection ends. */
function blockScopeOf(range: Range): { parent: Element; from: Element; to: Element } | null {
  const startBlock = blockChildOf(range.startContainer)
  let endBlock = blockChildOf(range.endContainer) ?? startBlock
  if (!startBlock || !endBlock) return null
  if (startBlock !== endBlock) {
    const beforeEnd = range.cloneRange()
    beforeEnd.selectNodeContents(endBlock)
    beforeEnd.setEnd(range.endContainer, range.endOffset)
    if (beforeEnd.toString().length === 0) {
      let previous = endBlock.previousElementSibling
      while (previous && !previous.matches(BLOCK_ANCESTOR_SELECTOR)) previous = previous.previousElementSibling
      endBlock = previous ?? startBlock
    }
  }
  const parent = startBlock.parentElement
  if (!parent || endBlock.parentElement !== parent) {
    // ends in different parents: each block is its own context unit
    return { parent: parent ?? startBlock, from: startBlock, to: startBlock }
  }
  return { parent, from: startBlock, to: endBlock }
}

function collectBlocks(parent: Element, from: Element, to: Element): Element[] {
  const children = Array.from(parent.children)
  const start = children.indexOf(from)
  const end = children.indexOf(to)
  if (start < 0 || end < 0) return [from]
  return children.slice(Math.min(start, end), Math.max(start, end) + 1)
}

function textOf(node: Node): string {
  return (node.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function windowAround(scope: string, selected: string): string | undefined {
  const at = scope.indexOf(selected.slice(0, 40))
  if (at < 0) return undefined
  const half = Math.floor((CONTEXT_MAX_CHARS - selected.length) / 2)
  const start = Math.max(0, at - half)
  const end = Math.min(scope.length, at + selected.length + half)
  const windowed = scope.slice(start, end)
  if (!normalizedContains(windowed, selected)) return undefined
  return windowed.trim()
}

// ── Page metadata (capture.md §5) ───────────────────────────────────────

export interface PageMeta {
  title: string
  author?: string[]
  published?: string
  description?: string
}

function metaContent(doc: Document, selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const value = doc.querySelector(selector)?.getAttribute('content')?.trim()
    if (value) return value
  }
  return undefined
}

export function extractPageMeta(doc: Document, sourceHost: string): PageMeta {
  const structured = structuredArticleMeta(doc)
  const title = clipText(doc.title?.trim() || sourceHost, TITLE_MAX_CHARS) ?? sourceHost
  const author = structured.author || metaContent(doc, ['meta[name="author"]', 'meta[property="article:author"]'])
  const authorList = splitAuthors(author)
    .map(name => name.trim())
    .filter(name => name.length > 0 && name.length <= LIST_ITEM_MAX_CHARS)
  const publishedRaw =
    structured.published || metaContent(doc, ['meta[property="article:published_time"]', 'meta[name="date"]', 'meta[name="publish-date"]', 'meta[itemprop="datePublished"]'])
  const published = /^\d{4}-\d{2}-\d{2}/.exec(publishedRaw ?? '')?.[0]
  const description = clipText(structured.description || metaContent(doc, ['meta[name="description"]', 'meta[property="og:description"]']), TEXT_MAX_CHARS)
  return {
    title,
    ...(authorList.length > 0 ? { author: authorList } : {}),
    ...(published !== undefined && isValidDate(published) ? { published } : {}),
    ...(description !== undefined ? { description } : {}),
  }
}

// entry.md §5.2 limits; meta never blocks a save (capture.md §5, RV-CAP-06)
const TITLE_MAX_CHARS = 1000
const TEXT_MAX_CHARS = 1000
const LIST_ITEM_MAX_CHARS = 100

/** Free text clips at the limit with newlines folded to spaces. */
function clipText(value: string | undefined, max: number): string | undefined {
  if (!value) return value
  const folded = value.replace(/\s+/g, ' ').trim()
  return folded.length > max ? folded.slice(0, max) : folded
}

/** Multi-author bylines are comma- or semicolon-separated (or one string). */
function splitAuthors(raw: string | undefined): string[] {
  if (!raw) return []
  const split = raw.split(/[,;،；]/)
  // a single long name was not a list: keep it whole (it fails the length
  // filter above and the author property is simply not set)
  if (split.length === 1) return [raw]
  return split
}

function isValidDate(date: string): boolean {
  const [y, m, d] = date.split('-').map(Number)
  const probe = new Date(Date.UTC(y!, m! - 1, d))
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m! - 1 && probe.getUTCDate() === d
}

// ── Video screenshot sources (capture.md §5) ───────────────────────────

export interface ScreenshotSource {
  sourceUrl: string
  /** A watch page can advance to another video while the editor is open. */
  meta?: PageMeta & { video?: string; timestamp?: number; channel?: string }
}

function youtubeVideoId(url: URL): string | undefined {
  if (url.protocol !== 'https:') return undefined
  if (url.host === 'youtu.be') return /^\/([\w-]{1,64})\/?$/.exec(url.pathname)?.[1]
  if (!['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(url.host)) return undefined
  if (url.pathname === '/watch') {
    const id = url.searchParams.get('v')
    return id && /^[\w-]{1,64}$/.test(id) ? id : undefined
  }
  return /^\/(?:shorts|embed)\/([\w-]{1,64})\/?$/.exec(url.pathname)?.[1]
}

/** Keep the playlist, hash and original encoding of other parameters. Token stripping stays in cleanSourceUrl. */
function atSecond(url: URL, second: number): string {
  const kept = url.search
    .slice(1)
    .split('&')
    .filter(part => part && !new URLSearchParams(part).has('t'))
  url.search = [...kept, `t=${second}s`].join('&')
  return url.href
}

/** Read the main player when pixels are requested, before any editing, playback or in-page navigation. */
export function screenshotSource(doc: Document, permalink: string): ScreenshotSource {
  const sourceUrl = doc.defaultView?.location.href ?? permalink
  let url: URL
  try {
    url = new URL(sourceUrl)
  } catch {
    return { sourceUrl: permalink }
  }
  const video = youtubeVideoId(url)
  if (!video) return { sourceUrl: permalink }

  const meta = extractPageMeta(doc, normalizeHost(sourceUrl))
  const watch = doc.querySelector(url.pathname.startsWith('/shorts/') ? 'ytd-reel-video-renderer[is-active]' : 'ytd-watch-flexy:not([hidden])')
  const current = watch?.getAttribute('video-id')
  // The previous player's DOM can still be present while the next video loads.
  if (current && current !== video) return { sourceUrl, meta: { title: meta.title } }
  const root = watch ?? doc
  const player = root.querySelector('#movie_player, #shorts-player') ?? root.querySelector('#player')
  const media = (player ?? root).querySelector<HTMLVideoElement>('video.html5-main-video') ?? player?.querySelector('video')
  const heading = root.querySelector('ytd-watch-metadata h1, #title h1, #info-contents h1, ytm-slim-video-metadata-section-renderer h1')
  const title = clipText(heading?.textContent?.trim() || metaContent(doc, ['meta[property="og:title"]']) || doc.title.replace(/ - YouTube$/, ''), TITLE_MAX_CHARS) || meta.title
  if (!media) return { sourceUrl, meta: { ...meta, title } }
  const owner = root.querySelector('#owner #channel-name, ytd-video-owner-renderer #channel-name, ytm-slim-owner-renderer .slim-owner-channel-name')
  const channel = clipText(owner?.textContent?.trim() || metaContent(doc, ['meta[name="author"]']), TEXT_MAX_CHARS)
  const labels = { ...meta, title, video, ...(channel ? { channel } : {}) }
  const timestamp = Math.floor(media.currentTime)
  if (
    media.closest('.ad-showing, .ad-interrupting') ||
    media.seeking ||
    media.readyState < media.HAVE_CURRENT_DATA ||
    !Number.isFinite(media.duration) ||
    !Number.isSafeInteger(timestamp) ||
    timestamp < 0
  ) {
    return { sourceUrl, meta: labels }
  }

  return { sourceUrl: atSecond(url, timestamp), meta: { ...labels, timestamp } }
}

// ── Permalinks (capture.md §5) ──────────────────────────────────────────

type PermalinkKind = 'block' | 'post' | 'code' | 'table' | 'figure' | 'quote' | 'section' | 'article'

/**
 * The block's own permalink when a platform rule matches, otherwise
 * undefined. Clips and screenshots both record this, falling back to the
 * page address (`resolvePermalink`). Platform rules (X posts, Medium
 * articles) live here and nowhere else — new sites are added by appending
 * a rule, not by scattering hostname checks (capture.md §5).
 */
export function ownPermalink(node: Node | null, pageUrl: string, kind?: PermalinkKind): string | undefined {
  const doc = node?.ownerDocument
  if (!doc) return undefined

  // X post: the permalink is the post's own status link
  const post = (node instanceof Element ? node : node?.parentElement)?.closest?.('article[data-testid="tweet"]')
  if (post) {
    const status = Array.from(post.querySelectorAll('a[href*="/status/"]')).find(link => link.querySelector('time'))
    if (status) {
      const absolute = absoluteUrl(status.getAttribute('href'), doc.baseURI)
      if (absolute) return absolute
    }
  }

  // Medium article: the canonical address, not the reading-interface URL
  if (kind === 'article') {
    const canonical = mediumCanonical(doc)
    if (canonical) return canonical
  }

  // Section: page URL plus the heading's anchor (selections take the page URL)
  if (kind === 'section') {
    const heading = headingOf(node)
    if (heading) {
      const anchor = heading.id || heading.parentElement?.id
      if (anchor && !heading.id.startsWith('user-content-')) {
        const withAnchor = new URL(pageUrl)
        withAnchor.hash = `#${anchor}`
        return withAnchor.href
      }
    }
  }

  return undefined
}

/** `ownPermalink`, or the page address when no rule matches (capture.md §5). */
export function resolvePermalink(node: Node | null, pageUrl: string, kind?: PermalinkKind): string {
  return ownPermalink(node, pageUrl, kind) ?? pageUrl
}

/** Medium's own address for the article, when this page is a Medium article. */
function mediumCanonical(doc: Document): string | undefined {
  let host: string
  try {
    host = new URL(doc.baseURI).hostname
  } catch {
    return undefined
  }
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href')
  if (!canonical) return undefined
  const absolute = absoluteUrl(canonical, doc.baseURI)
  if (!absolute) return undefined
  const canonicalHost = new URL(absolute).hostname
  if (host !== 'medium.com' && canonicalHost !== 'medium.com') return undefined
  return absolute
}

function headingOf(node: Node | null): HTMLElement | null {
  let el: HTMLElement | null = node instanceof HTMLElement ? node : (node?.parentElement ?? null)
  while (el) {
    if (/^h[1-4]$/.test(el.tagName.toLowerCase())) return el
    const heading = el.querySelector<HTMLElement>(':scope > h1, :scope > h2, :scope > h3, :scope > h4')
    if (heading) return heading
    if (el.tagName.toLowerCase() === 'article') return null
    el = el.parentElement
  }
  return null
}

function absoluteUrl(href: string | null | undefined, baseUrl: string): string | undefined {
  if (!href) return undefined
  try {
    const url = new URL(href, baseUrl)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}
