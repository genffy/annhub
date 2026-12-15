/**
 * The selection menu — clip, screenshot and translate, in that
 * order, with accessible icon buttons (docs/product/extension.md §2.1). It appears for
 * mouse drags and keyboard selections alike (no minimum length; an
 * all-whitespace selection never shows it), keyboard users drive it with
 * Tab and Enter, and hovering or focusing an action for ~300ms floats a dark
 * consequence card outside the menu — the pill itself is always one row of
 * buttons and never grows for a hint. The pill is always dark whatever the
 * system appearance: it floats over content, it is not a surface.
 */
import { isBlankText } from '../../core/normalize'
import { overlayIcon } from './icons'
import { isUserInput } from './user-input'
import { uiText } from './ui-text'

const ROOT_ATTR = 'data-ann-ui'
const HINT_DELAY_MS = 300
const VIEWPORT_MARGIN = 8
const SELECTION_GAP = 8
/** A box this close to the viewport width is the page, not a column beside a sidebar. */
const PAGE_GUTTER = 48
const plainSelectionText = new WeakMap<Range, string>()

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

/**
 * The first line of a selection. Inline fragments on that line (a post splits
 * one line into spans and links) become one box; later lines do not, so a tall
 * selection still anchors where it starts. Zero-size caret rects are ignored.
 */
export function anchorLineBox(rects: readonly Box[], fallback: Box): Box {
  const visible = rects.filter(rect => rect.width >= 1 && rect.height >= 1)
  if (visible.length === 0) return fallback
  const topmost = visible.reduce((best, rect) => (rect.top < best.top ? rect : best))
  const line = visible.filter(rect => rect.bottom > topmost.top + 0.5 && rect.top < topmost.bottom - 0.5)
  const rows = line.length > 0 ? line : [topmost]
  const left = Math.min(...rows.map(rect => rect.left))
  const right = Math.max(...rows.map(rect => rect.right))
  const top = Math.min(...rows.map(rect => rect.top))
  const bottom = Math.max(...rows.map(rect => rect.bottom))
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

/**
 * Center the menu on the selection's first line, above that line when it fits
 * and below it otherwise. Keep it inside `column` when that box is a content
 * column rather than the page.
 *
 * Every box is viewport CSS pixels — the same space as `getClientRects` and
 * `position: fixed`. Do not add a scroll offset or an iframe's position in
 * the parent page: an inner scroller (the column x.com actually scrolls) is
 * already in the rect, and a child frame positions its menu in its own viewport.
 * Placing at the selection's right edge whenever the viewport has room parks
 * the menu on the next column (x.com Home's Premium / search sidebar).
 */
export function placeSelectionMenu(
  anchor: Box,
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  column: Box | null,
): { left: number; top: number } {
  const limits = horizontalLimits(column, menu.width, viewport.width)
  let left = anchor.left + anchor.width / 2 - menu.width / 2
  if (left + menu.width > limits.right) left = limits.right - menu.width
  if (left < limits.left) left = limits.left
  const minLeft = VIEWPORT_MARGIN
  const maxLeft = Math.max(minLeft, viewport.width - menu.width - VIEWPORT_MARGIN)
  left = Math.min(Math.max(minLeft, left), maxLeft)

  const above = anchor.top - SELECTION_GAP - menu.height
  const below = anchor.bottom + SELECTION_GAP
  const top = above >= VIEWPORT_MARGIN ? above : Math.min(Math.max(VIEWPORT_MARGIN, below), Math.max(VIEWPORT_MARGIN, viewport.height - menu.height - VIEWPORT_MARGIN))
  return { left, top }
}

function horizontalLimits(column: Box | null, menuWidth: number, viewportWidth: number): { left: number; right: number } {
  const page = { left: VIEWPORT_MARGIN, right: viewportWidth - VIEWPORT_MARGIN }
  if (!column || column.width < menuWidth || column.width > viewportWidth - PAGE_GUTTER) return page
  return { left: Math.max(page.left, column.left), right: Math.min(page.right, column.right) }
}

/** Nearest ancestor box that can hold the menu and is not the page itself. */
export function contentColumnRect(range: Range, menuWidth: number, viewportWidth: number): DOMRect | null {
  const doc = range.commonAncestorContainer.ownerDocument
  const view = doc?.defaultView
  if (!doc || !view) return null
  let el: Element | null = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement
  while (el && el !== doc.documentElement && el !== doc.body) {
    const display = view.getComputedStyle(el).display
    if (display !== 'inline' && display !== 'contents' && display !== 'none') {
      const box = el.getBoundingClientRect()
      if (box.width >= menuWidth && box.height >= 1 && box.width <= viewportWidth - PAGE_GUTTER) return box
    }
    const root = el.getRootNode()
    el = el.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
  }
  return null
}

export function plainTextForSelection(range: Range): string | undefined {
  return plainSelectionText.get(range)
}

export interface SelectionMenuHooks {
  onClip(): void
  /** Absent in a child frame: the screenshot session belongs to the top frame's viewport, so the menu offers clipping only. */
  onScreenshot?(): void
  onTranslate?(text: string, range: Range): void
}

type ActionName = 'menu.clip' | 'menu.screenshot' | 'menu.translate'

export class SelectionMenu {
  private host: HTMLElement | null = null
  private tipEl: HTMLElement | null = null
  private hintTimer: number | null = null
  private focusIndex = -1
  private currentRange: Range | null = null
  private cleanupFns: (() => void)[] = []

  constructor(
    private readonly doc: Document,
    private readonly hooks: SelectionMenuHooks,
  ) {}

  /** Shows the menu for a live selection; the range is re-read on trigger. */
  show(range: Range): void {
    this.dismiss()
    this.currentRange = range

    const host = this.doc.createElement('div')
    host.setAttribute(ROOT_ATTR, 'selection-menu')
    host.setAttribute('role', 'menu')

    const { onClip, onScreenshot, onTranslate } = this.hooks
    const actions = [this.action('menu.clip', 'ann-menu-clip', onClip)]
    if (onScreenshot) actions.push(this.action('menu.screenshot', 'ann-menu-shot', onScreenshot))
    if (onTranslate) {
      // Moving keyboard focus onto a button can collapse the selection. Keep the
      // visible text, including paragraph breaks and the shadow-root fallback.
      const text = (plainTextForSelection(range) ?? this.doc.getSelection()?.toString() ?? range.toString()).trim()
      if (text) actions.push(this.action('menu.translate', 'ann-menu-translate', () => onTranslate(text, range)))
    }
    const buttons = actions.map(action => action.button)
    const row = this.doc.createElement('div')
    row.className = 'ann-menu-row'
    row.append(...buttons)
    // the consequence card lives in the same host but outside the layout:
    // empty it renders nothing, and the pill is never taller for a hint
    const tip = this.doc.createElement('div')
    tip.className = 'ann-menu-tip'
    tip.setAttribute('aria-live', 'polite')
    host.append(row, tip)
    this.doc.documentElement.appendChild(host)
    this.host = host
    this.tipEl = tip
    this.position(range)

    const onKey = (event: KeyboardEvent): void => {
      if (!isUserInput(event)) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        this.dismiss()
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        this.focusIndex = (this.focusIndex + 1) % buttons.length
        buttons[this.focusIndex]!.focus()
        return
      }
      if (event.key === 'Enter') {
        // Enter fires the action of the button that actually holds focus; with
        // caret browsing the arrows can move focus off the menu, and a stale
        // recorded index must not fire instead. A bare Enter —
        // nothing of ours focused — still belongs to the page (extension.md §2.1).
        const index = buttons.indexOf(this.doc.activeElement as HTMLButtonElement)
        if (index < 0) return
        event.preventDefault()
        actions[index]!.run()
      }
    }
    this.doc.addEventListener('keydown', onKey, true)
    this.cleanupFns.push(() => this.doc.removeEventListener('keydown', onKey, true))
  }

  private action(key: ActionName, className: string, run: () => void) {
    const name = uiText(key)
    const button = this.doc.createElement('button')
    button.className = `ann-menu-action ${className}`
    button.setAttribute('role', 'menuitem')
    // icon-only: the name lives in the consequence card and the accessible name
    button.setAttribute('aria-label', name)
    button.title = name
    button.type = 'button'
    if (key === 'menu.translate') button.append(overlayIcon(this.doc, 'languages', 16))
    button.addEventListener('pointerenter', () => this.showHint(key))
    button.addEventListener('focus', () => this.showHint(key))
    button.addEventListener('pointerleave', () => this.clearHint())
    button.addEventListener('blur', () => this.clearHint())
    button.addEventListener('click', event => {
      if (!isUserInput(event)) return
      run()
    })
    return { button, run }
  }

  /** The live selection the menu was opened for; reads it fresh at trigger time. */
  range(): Range | null {
    return this.currentRange
  }

  private showHint(nameKey: ActionName): void {
    this.clearHint()
    this.hintTimer = window.setTimeout(() => {
      const tip = this.tipEl
      if (!tip || !this.host) return
      const name = this.doc.createElement('span')
      name.textContent = uiText(nameKey)
      const desc = this.doc.createElement('span')
      desc.className = 'ann-menu-tip-desc'
      desc.textContent = uiText(`${nameKey}.hint`)
      tip.replaceChildren(name, desc)
      this.placeTip(tip)
    }, HINT_DELAY_MS)
  }

  /**
   * Outside the menu: above it when the menu sits above the selection, below it
   * when the menu dropped below — left-aligned with the menu's own left edge.
   * The viewport edge clamps the card back inside (it may then overlap the menu,
   * which is ours); it is never flipped to the selection's side, where it would
   * cover what the user is reading.
   */
  private placeTip(tip: HTMLElement): void {
    const host = this.host
    const view = this.doc.defaultView
    if (!host || !view) return
    tip.style.left = '0px'
    tip.style.top = '0px'
    const tipWidth = tip.offsetWidth || 120
    const tipHeight = tip.offsetHeight || 40
    const hostBox = host.getBoundingClientRect()
    const gap = 10
    const edge = 4
    let top: number
    if (host.classList.contains('ann-menu-below')) {
      top = host.offsetHeight + gap
      if (hostBox.bottom + gap + tipHeight > view.innerHeight - edge) top = view.innerHeight - edge - tipHeight - hostBox.top
    } else {
      top = -tipHeight - gap
      if (hostBox.top - gap - tipHeight < edge) top = edge - hostBox.top
    }
    let left = 0
    if (hostBox.left + tipWidth > view.innerWidth - edge) left = view.innerWidth - edge - tipWidth - hostBox.left
    tip.style.top = `${Math.round(top)}px`
    tip.style.left = `${Math.round(left)}px`
  }

  private clearHint(): void {
    if (this.hintTimer !== null) {
      window.clearTimeout(this.hintTimer)
      this.hintTimer = null
    }
    if (this.tipEl) this.tipEl.textContent = ''
  }

  private position(range: Range): void {
    if (!this.host) return
    const view = this.doc.defaultView
    if (!view) return
    const box = this.host
    // measure without layout thrash: place, then clamp
    box.style.visibility = 'hidden'
    box.style.left = '0px'
    box.style.top = '0px'
    const menu = { width: box.offsetWidth || 240, height: box.offsetHeight || 40 }
    const anchor = anchorLineBox(clientRectsOf(range), range.getBoundingClientRect())
    const column = contentColumnRect(range, menu.width, view.innerWidth)
    const placed = placeSelectionMenu(anchor, menu, { width: view.innerWidth, height: view.innerHeight }, column)
    box.style.left = `${placed.left}px`
    box.style.top = `${placed.top}px`
    box.style.visibility = ''
    // the caret points at the selection's middle, and the consequence card
    // takes the side away from the selection: both read which side the menu is on
    const below = placed.top > anchor.top
    box.classList.toggle('ann-menu-below', below)
    const caret = Math.round(Math.max(12, Math.min(menu.width - 12, anchor.left + anchor.width / 2 - placed.left)))
    box.style.setProperty('--ann-caret', `${caret}px`)
  }

  dismiss(): void {
    this.cleanupFns.forEach(fn => fn())
    this.cleanupFns = []
    this.host?.remove()
    this.host = null
    this.tipEl = null
    this.currentRange = null
    this.focusIndex = -1
    this.clearHint()
  }

  isShowing(): boolean {
    return this.host !== null
  }
}

/**
 * Whitespace-only selections never show the menu (extension.md §2.1), and
 * neither do selections inside editable areas (capture.md §3, US-CAP-01):
 * the user is editing, not capturing — the menu would swallow Enter and
 * silently save a clip of the draft.
 */
export function selectableRange(doc: Document, shadowRoot?: ShadowRoot): Range | null {
  const selection = doc.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  let range = selection.getRangeAt(0)
  if (range.collapsed && selection.toString().trim() && selection.getComposedRanges) {
    const roots: ShadowRoot[] = shadowRoot ? [shadowRoot] : []
    const visit = (parent: Document | ShadowRoot) => {
      for (const element of parent.querySelectorAll('*')) {
        if (element.shadowRoot) {
          if (!roots.includes(element.shadowRoot)) roots.push(element.shadowRoot)
          visit(element.shadowRoot)
        }
      }
    }
    visit(doc)
    for (const root of roots) {
      const composed = selection.getComposedRanges({ shadowRoots: [root] })[0]
      if (!composed) continue
      const candidate = doc.createRange()
      candidate.setStart(composed.startContainer, composed.startOffset)
      candidate.setEnd(composed.endContainer, composed.endOffset)
      if (candidate.toString().trim()) {
        range = candidate
        break
      }
    }
  }
  if (range.collapsed && selection.toString().trim() && !selection.getComposedRanges) {
    let root = shadowRoot ?? (selection.anchorNode instanceof Element ? selection.anchorNode.shadowRoot : null)
    if (!root) {
      const wanted = selection.toString().replace(/\s+/g, ' ').trim()
      root = [...doc.querySelectorAll('*')].map(element => element.shadowRoot).find(candidate => candidate?.textContent?.replace(/\s+/g, ' ').includes(wanted)) ?? null
    }
    const host = root?.host
    if (!host) return null
    if (root?.activeElement && editableHostOf(root.activeElement)) return null
    range = doc.createRange()
    range.selectNode(host)
    plainSelectionText.set(range, selection.toString())
  }
  if (range.collapsed) return null
  if (isBlankText(plainSelectionText.get(range) ?? range.toString())) return null
  if (selectionIsEditable(range)) return null
  return range
}

/** True when either end of the selection sits in an editing host. */
function selectionIsEditable(range: Range): boolean {
  return editableHostOf(range.startContainer) !== null || editableHostOf(range.endContainer) !== null
}

function clientRectsOf(range: Range): Box[] {
  if (typeof range.getClientRects !== 'function') return []
  return [...range.getClientRects()]
}

function editableHostOf(node: Node | null): Element | null {
  let el: Element | null = node instanceof Element ? node : (node?.parentElement ?? null)
  while (el) {
    const host = el as HTMLElement
    if (host.isContentEditable) return el
    const tag = el.tagName.toLowerCase()
    if (tag === 'input' || tag === 'textarea') return el
    el = el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null
  }
  return null
}
