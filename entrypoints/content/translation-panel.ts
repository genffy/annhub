import { currentUiLanguage } from '../../utils/ui-language'
import { overlayIcon } from './icons'
import { anchorLineBox, contentColumnRect, placeSelectionMenu } from './selection-menu'
import { translateSelection, translationLanguages } from './translation'
import { uiText } from './ui-text'
import { isUserInput } from './user-input'

function languageSelect(kind: 'source' | 'target'): HTMLSelectElement {
  const select = document.createElement('select')
  select.setAttribute('aria-label', uiText(`translation.${kind}`))
  if (kind === 'source') select.add(new Option(uiText('translation.auto'), ''))
  for (const language of translationLanguages) select.add(new Option(uiText(`translation.${language}`), language))
  return select
}

function button(label: string, icon?: 'x' | 'clipboard-copy'): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  if (icon) el.append(overlayIcon(document, icon, 15))
  if (icon === 'x') el.setAttribute('aria-label', label)
  else el.append(label)
  return el
}

/** A single ephemeral selection. Replacing a request also invalidates its
 * progress and clipboard callbacks, even when the browser ignores abort. */
export function showTranslation(text: string, range: Range, onDismiss: () => void): () => void {
  const anchor = anchorLineBox([...range.getClientRects()], range.getBoundingClientRect())
  const lifetime = new AbortController()
  const panel = document.createElement('div')
  panel.dataset.annUi = 'translation'
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-label', uiText('translation.local'))
  panel.dir = 'ltr'
  panel.translate = false

  const header = document.createElement('div')
  header.className = 'ann-tr-row'
  const close = button(uiText('common.close'), 'x')
  const source = languageSelect('source')
  const target = languageSelect('target')
  const language = currentUiLanguage()
  target.value = language
  header.append(overlayIcon(document, 'languages', 18), source, '→', target, close)

  const original = document.createElement('div')
  original.className = 'ann-tr-original'
  original.dir = 'auto'
  original.textContent = text
  const output = document.createElement('div')
  output.className = 'ann-tr-result'
  output.dir = 'auto'
  output.setAttribute('aria-live', 'polite')
  const footer = document.createElement('div')
  footer.className = 'ann-tr-row'
  const status = document.createElement('span')
  status.setAttribute('role', 'status')
  const copy = button(uiText('translation.copy'), 'clipboard-copy')
  const retry = button(uiText('toast.retry'))
  footer.append(status, copy, retry)
  panel.append(header, original, output, footer)
  document.documentElement.append(panel)

  const position = (): void => {
    const width = panel.offsetWidth
    const placed = placeSelectionMenu(anchor, { width, height: panel.offsetHeight }, { width: innerWidth, height: innerHeight }, contentColumnRect(range, width, innerWidth))
    panel.style.left = `${placed.left}px`
    panel.style.top = `${placed.top}px`
  }
  window.addEventListener('resize', position, { signal: lifetime.signal })

  let request: AbortController | undefined
  let autoTarget = true
  let translation = ''
  const run = async (): Promise<void> => {
    request?.abort()
    const active = new AbortController()
    request = active
    const { signal } = active
    // A browser may never settle create() when the component download stalls.
    // Give active downloads more time each time they make progress.
    let timer: number | undefined
    const keepAlive = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        active.abort()
        status.textContent = uiText('translation.timeout')
        retry.hidden = false
        position()
      }, 90_000)
    }
    signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
    keepAlive()
    translation = ''
    copy.hidden = retry.hidden = true
    output.textContent = ''
    status.textContent = uiText(source.value ? 'translation.working' : 'translation.detecting')
    position()
    const result = await translateSelection({
      text,
      source: source.value,
      target: autoTarget ? language : target.value,
      autoTarget,
      signal,
      onPair(pair) {
        keepAlive()
        source.value = original.lang = pair.sourceLanguage
        target.value = output.lang = pair.targetLanguage
        status.textContent = uiText('translation.working')
      },
      onProgress(percent) {
        keepAlive()
        status.textContent = percent === 100 ? uiText('translation.working') : uiText('translation.downloading', { percent })
      },
    })
    window.clearTimeout(timer)
    if (signal.aborted) return
    if ('error' in result) {
      status.textContent = uiText(`translation.${result.error}`)
      retry.hidden = !['activation', 'failed', 'chooseSource'].includes(result.error)
    } else {
      translation = result.text
      output.textContent = translation
      status.textContent = uiText('translation.local')
      copy.hidden = false
    }
    position()
  }

  const dismiss = (): void => {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    request?.abort()
    panel.remove()
    onDismiss()
  }
  close.addEventListener('click', event => {
    if (isUserInput(event)) dismiss()
  })
  panel.addEventListener('keydown', event => event.stopPropagation())
  document.addEventListener(
    'keydown',
    event => {
      if (!isUserInput(event) || event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      dismiss()
    },
    { capture: true, signal: lifetime.signal },
  )
  panel.addEventListener('change', event => {
    if (!isUserInput(event) || (event.target !== source && event.target !== target)) return
    if (event.target === target) autoTarget = false
    void run()
  })
  retry.addEventListener('click', event => {
    if (isUserInput(event)) void run()
  })
  const copyResult = async (): Promise<void> => {
    const active = request
    try {
      // Copy the actual result, never the page-mutable DOM.
      await navigator.clipboard.writeText(translation)
      if (!active?.signal.aborted) status.textContent = uiText('shot.copied')
    } catch {
      if (!active?.signal.aborted) status.textContent = uiText('translation.copyFailed')
    }
  }
  copy.addEventListener('click', event => {
    if (isUserInput(event) && translation) void copyResult()
  })
  window.addEventListener('pagehide', dismiss, { signal: lifetime.signal })
  void run()
  source.focus({ preventScroll: true })
  return dismiss
}
