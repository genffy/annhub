import { afterEach, describe, expect, it, vi } from 'vitest'
import { showTranslation } from '../translation-panel'

vi.mock('../user-input', () => ({ isUserInput: () => true }))

function openPanel() {
  const range = document.createRange()
  range.selectNodeContents(document.body)
  const rect = new DOMRect(128, 64, 96, 20)
  Object.assign(range, { getClientRects: () => [rect], getBoundingClientRect: () => rect })
  vi.stubGlobal('chrome', { i18n: { getUILanguage: () => 'zh', detectLanguage: async () => ({ languages: [{ language: 'en' }] }) } })
  vi.stubGlobal('LanguageDetector', undefined)
  const dismiss = showTranslation('This is a selection', range, vi.fn())
  const panel = document.querySelector('[data-ann-ui="translation"]')!
  const [source, target] = panel.querySelectorAll('select')
  const status = panel.querySelector('[role="status"]')!
  const output = panel.querySelector('.ann-tr-result')!
  return { dismiss, panel, source: source!, target: target!, status, output }
}

function choose(select: HTMLSelectElement, value: string) {
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'))
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('translation panel', () => {
  it('ignores a late result after switching languages, preserves the text on clipboard failure, and closes with Escape', async () => {
    let finish!: (text: string) => void
    const slow = new Promise<string>(resolve => {
      finish = resolve
    })
    const translate = vi.fn().mockReturnValueOnce(slow).mockResolvedValue('Une sélection')
    const destroy = vi.fn()
    const create = vi.fn().mockResolvedValue({ translate, destroy })
    vi.stubGlobal('Translator', { availability: async () => 'available', create })
    const { panel, target, output, status } = openPanel()
    await vi.waitFor(() => expect(translate).toHaveBeenCalledOnce())
    choose(target, 'fr')
    expect(create.mock.calls[0]![0].signal.aborted).toBe(true)
    await vi.waitFor(() => expect(output.textContent).toBe('Une sélection'))
    finish('迟到的结果')
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(2))
    expect(output.textContent).toBe('Une sélection')
    expect(output.getAttribute('lang')).toBe('fr')
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    panel.querySelector<HTMLButtonElement>('.ann-tr-row button:not([aria-label]):not([hidden])')!.click()
    await vi.waitFor(() => expect(status.textContent).toContain('手动'))
    expect(writeText).toHaveBeenCalledWith('Une sélection')
    expect(output.textContent).toBe('Une sélection')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(panel.isConnected).toBe(false)
  })

  it('retries an unresponsive download without letting the timed-out request replace the new result', async () => {
    vi.useFakeTimers()
    const create = vi
      .fn()
      .mockImplementationOnce(({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
      .mockResolvedValue({ translate: async () => '选文', destroy: vi.fn() })
    vi.stubGlobal('Translator', { availability: async () => 'downloadable', create })
    const { panel, output, status, source } = openPanel()
    await vi.advanceTimersByTimeAsync(89_999)
    expect(source.value).toBe('en')
    expect(status.textContent).toContain('下载')
    await vi.advanceTimersByTimeAsync(1)
    expect(status.textContent).toContain('超时')
    expect(create.mock.calls[0]![0].signal.aborted).toBe(true)
    panel.querySelector<HTMLButtonElement>('button:last-child:not([aria-label])')!.click()
    await vi.advanceTimersByTimeAsync(1)
    expect(output.textContent).toBe('选文')
    // Let the old deadline pass, including any focus events queued by the DOM.
    await vi.advanceTimersByTimeAsync(90_000)
    expect(status.textContent).toBe('本机翻译')
    expect(create.mock.calls[1]![0].signal.aborted).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})
