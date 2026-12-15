// Relative, not '@/': the root tests import the copy, and their '@' is the repository root.
import type { ProductUi } from '../../components/product/types'

export type Locale = 'zh-CN' | 'en'

/** Section ids the header links to; each section component owns the matching `id`. */
export type SectionId = 'ways' | 'story' | 'library' | 'local' | 'faq'

export type EntryKind = 'clip' | 'screenshot' | 'highlight'

export interface StoryStep {
  id: 'select' | 'block' | 'shot' | 'read' | 'find' | 'export'
  when: string
  title: string
  body: string
  /** What the picture shows, for screen readers and for the caption under it. */
  caption: string
}

export type DifferenceVisual = 'entry' | 'obsidian' | 'properties' | 'offline'

/**
 * Every word of the landing page. Content follows docs/product/website.md; product terms follow docs/product/README.md §4
 * (Entry, Library, Clip, Highlight, Screenshot, Property). Text may use `code` between backticks.
 */
export interface LandingCopy {
  locale: Locale
  meta: {
    title: string
    description: string
    /** The social card image's alt text, shared by `og:image:alt` (docs/product/seo-geo.md §3.3). */
    ogImageAlt: string
    /** The browsers AnnHub runs in, for the SoftwareApplication markup (docs/product/seo-geo.md §5.2); `{version}` is the minimum. */
    operatingSystem: string
    /** The day the page's text last changed in substance, YYYY-MM-DD: the sitemap's lastmod (docs/product/seo-geo.md §3.5). */
    updated: string
  }
  header: {
    nav: { id: SectionId; label: string }[]
    language: { label: string; href: string; aria: string }
    /** The install entry, shown before `cta` from tablet width up (docs/product/website.md §4). */
    install: string
    cta: string
    home: string
    skip: string
    navLabel: string
  }
  hero: {
    chip: string
    lead: string
    body: string
    demo: string
    audience: string
    cta: string
    install: string
    facts: string[]
    captions: { page: string; reader: string; library: string }
    sketch: string
  }
  problem: { title: string; items: { title: string; body: string }[] }
  ways: {
    title: string
    kinds: { id: EntryKind; name: string; body: string; caption: string }[]
    unified: { lead: string }
    translation: { title: string; body: string; support: string; local: string; from: string; to: string; sentence: string; copy: string }
  }
  /** Page annotation and tab recording (docs/product/website.md §8, facts from annotate.md). */
  annotate: {
    title: string
    lead: string
    points: { title: string; body: string }[]
    boundary: string
    sketch: string
    captions: { annotate: string; editor: string; record: string }
  }
  story: {
    title: string
    intro: string
    steps: StoryStep[]
    stepOf: string
    prev: string
    next: string
    outro: string
  }
  tour: {
    title: string
    intro: string
    hint: string
    tasksLabel: string
    scope: string
    loading: string
    exportTitle: string
    exportHint: string
    empty: string
    pins: { title: string; body: string }[]
    /** Static illustrations under the interactive window (website.md §11); the interactive scope stays as defined above. */
    statics: { lead: string; items: { visual: 'steps' | 'stitch'; title: string; body: string }[] }
    sketch: string
  }
  diff: {
    title: string
    items: { visual: DifferenceVisual; title: string; body: string }[]
  }
  trust: {
    eyebrow: string
    title: string
    body: string
    items: { title: string; body: string }[]
    exception: { title: string; body: string }
    link: string
    diagram: { browser: string; entries: string; settings: string; server: string; none: string; fetch: string; page: string }
  }
  faq: { title: string; lead: string; items: { q: string; a: string; note?: string }[] }
  closing: {
    title: string
    body: string
    primary: string
    install: string
  }
  footer: { line: string; library: string; store: string; github: string; privacy: string; terms: string; analytics: string; copyright: string; navLabel: string }
  /** The analytics consent card (docs/product/website.md §19); the footer's `analytics` button reopens it. */
  consent: {
    label: string
    settingsLabel: string
    body: string
    policy: string
    allow: string
    deny: string
    current: { granted: string; denied: string }
  }
  /** The page shown for an address that does not exist (docs/product/website.md §20). */
  notFound: { title: string; reason: string; library: string; home: string }
  ui: ProductUi
}
