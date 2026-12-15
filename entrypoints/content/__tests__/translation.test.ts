import { afterEach, describe, expect, it, vi } from 'vitest'
import { translateSelection } from '../translation'

function setup() {
  const controller = new AbortController()
  const request = {
    text: 'The library makes it easy to find an article.',
    source: '',
    target: 'zh',
    autoTarget: true,
    signal: controller.signal,
    onPair: vi.fn(),
    onProgress: vi.fn(),
  }
  const detector = { detect: vi.fn().mockResolvedValue([{ detectedLanguage: 'en-US' }]), destroy: vi.fn() }
  const translator = { translate: vi.fn().mockResolvedValue('在资料库里可以轻松找到文章。'), destroy: vi.fn() }
  const LanguageDetector = { availability: vi.fn().mockResolvedValue('available'), create: vi.fn().mockResolvedValue(detector) }
  const Translator = { availability: vi.fn().mockResolvedValue('available'), create: vi.fn().mockResolvedValue(translator) }
  vi.stubGlobal('LanguageDetector', LanguageDetector)
  vi.stubGlobal('Translator', Translator)
  return { controller, request, detector, translator, LanguageDetector, Translator }
}

afterEach(() => vi.unstubAllGlobals())

describe('on-device selection translation', () => {
  it('uses only the selected text, normalizes language codes and releases both sessions', async () => {
    const { request, detector, translator, Translator } = setup()
    await expect(translateSelection(request)).resolves.toEqual({ text: '在资料库里可以轻松找到文章。' })
    expect(Translator.availability).toHaveBeenCalledWith({ sourceLanguage: 'en', targetLanguage: 'zh' })
    expect(detector.detect).toHaveBeenCalledWith(request.text, { signal: request.signal })
    expect(translator.translate).toHaveBeenCalledWith(request.text, { signal: request.signal })
    expect(detector.destroy).toHaveBeenCalledOnce()
    expect(translator.destroy).toHaveBeenCalledOnce()
  })

  it('switches the default destination for same-language text and respects explicit choices', async () => {
    const { request, detector, Translator } = setup()
    detector.detect.mockResolvedValue([{ detectedLanguage: 'zh-Hans' }])
    await translateSelection(request)
    expect(request.onPair).toHaveBeenCalledWith({ sourceLanguage: 'zh', targetLanguage: 'en' })
    await expect(translateSelection({ ...request, source: 'zh', autoTarget: false })).resolves.toEqual({ error: 'same' })
    expect(detector.detect).toHaveBeenCalledOnce()
    expect(Translator.create).toHaveBeenCalledOnce()
  })

  it('uses the extension language detector when the optional model is unavailable', async () => {
    const { request, LanguageDetector } = setup()
    LanguageDetector.availability.mockResolvedValue('unavailable')
    const detectLanguage = vi.fn().mockResolvedValue({ languages: [{ language: 'fr' }] })
    vi.stubGlobal('chrome', { i18n: { detectLanguage } })
    await translateSelection(request)
    expect(detectLanguage).toHaveBeenCalledWith(request.text)
    expect(request.onPair).toHaveBeenCalledWith({ sourceLanguage: 'fr', targetLanguage: 'zh' })
    expect(LanguageDetector.create).not.toHaveBeenCalled()
  })

  it('asks for manual input on detection failure and bypasses detection for manual input', async () => {
    const { request, detector, Translator } = setup()
    detector.detect.mockRejectedValue(new Error(request.text))
    vi.stubGlobal('chrome', { i18n: { detectLanguage: vi.fn().mockResolvedValue({ languages: [] }) } })
    await expect(translateSelection(request)).resolves.toEqual({ error: 'chooseSource' })
    expect(detector.destroy).toHaveBeenCalledOnce()
    expect(Translator.availability).not.toHaveBeenCalled()
    Translator.availability.mockResolvedValue('unavailable')
    await expect(translateSelection({ ...request, source: 'ja' })).resolves.toEqual({ error: 'pair' })
    expect(Translator.create).not.toHaveBeenCalled()
    expect(detector.detect).toHaveBeenCalledOnce()
  })

  it('does not even start detection without a translator', async () => {
    const { request, LanguageDetector } = setup()
    vi.stubGlobal('Translator', undefined)
    await expect(translateSelection(request)).resolves.toEqual({ error: 'unsupported' })
    expect(LanguageDetector.availability).not.toHaveBeenCalled()
  })

  it('reports model progress, discards browser errors and releases failed sessions', async () => {
    const { request, translator, Translator } = setup()
    Translator.availability.mockResolvedValue('downloadable')
    Translator.create.mockImplementation(async ({ monitor }) => {
      const events = new EventTarget()
      monitor(events)
      events.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded: 0.5 }))
      return translator
    })
    translator.translate.mockRejectedValue(new Error(request.text))
    await expect(translateSelection(request)).resolves.toEqual({ error: 'failed' })
    expect(request.onProgress).toHaveBeenCalledWith(50)
    expect(translator.destroy).toHaveBeenCalledOnce()
    Translator.create.mockRejectedValue(new DOMException('Requires activation', 'NotAllowedError'))
    await expect(translateSelection(request)).resolves.toEqual({ error: 'activation' })
  })

  it('recovers once when Chrome finishes loading a local pair during creation', async () => {
    const { request, Translator } = setup()
    const coldStart = new DOMException('Not ready', 'NotSupportedError')
    Translator.availability.mockResolvedValueOnce('downloadable')
    Translator.create.mockRejectedValueOnce(coldStart)
    await expect(translateSelection(request)).resolves.toHaveProperty('text')
    expect(Translator.create).toHaveBeenCalledTimes(2)
    Translator.create.mockRejectedValue(coldStart)
    await expect(translateSelection(request)).resolves.toEqual({ error: 'failed' })
    expect(Translator.create).toHaveBeenCalledTimes(4)
    Translator.availability.mockResolvedValue('downloadable')
    await expect(translateSelection(request)).resolves.toEqual({ error: 'failed' })
    expect(Translator.create).toHaveBeenCalledTimes(5)
  })

  it('never starts translation if detection finishes after cancellation', async () => {
    const { request, controller, detector, Translator } = setup()
    detector.detect.mockImplementation(async () => {
      controller.abort()
      return [{ detectedLanguage: 'en' }]
    })
    await translateSelection(request)
    expect(detector.destroy).toHaveBeenCalledOnce()
    expect(request.onPair).not.toHaveBeenCalled()
    expect(Translator.create).not.toHaveBeenCalled()
  })
})
