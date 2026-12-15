/** Chrome's on-device APIs are optional and independent (extension.md §2.1).
 * Only invoked by the translation panel. No network provider or stored history. */
export const translationLanguages = ['zh', 'en', 'ja', 'es', 'fr', 'de'] as const

type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available'
interface SessionOptions {
  signal: AbortSignal
  monitor(target: EventTarget): void
}
interface LanguagePair {
  sourceLanguage: string
  targetLanguage: string
}
interface TranslationApis {
  LanguageDetector?: {
    availability(): Promise<Availability>
    create(options: SessionOptions): Promise<{
      detect(text: string, options: { signal: AbortSignal }): Promise<{ detectedLanguage: string }[]>
      destroy(): void
    }>
  }
  Translator?: {
    availability(pair: LanguagePair): Promise<Availability>
    create(options: SessionOptions & LanguagePair): Promise<{
      translate(text: string, options: { signal: AbortSignal }): Promise<string>
      destroy(): void
    }>
  }
}

interface TranslationRequest {
  text: string
  source: string
  target: string
  autoTarget: boolean
  signal: AbortSignal
  onPair(pair: LanguagePair): void
  onProgress(percentage: number): void
}

type TranslationResult = { text: string } | { error: 'unsupported' | 'chooseSource' | 'same' | 'pair' | 'failed' | 'activation' }

async function detectLanguage(api: TranslationApis['LanguageDetector'], text: string, options: SessionOptions): Promise<string | undefined> {
  if (!api || (await api.availability()) === 'unavailable') return
  options.signal.throwIfAborted()
  const detector = await api.create(options)
  try {
    options.signal.throwIfAborted()
    const [best] = await detector.detect(text, { signal: options.signal })
    return best?.detectedLanguage
  } finally {
    detector.destroy()
  }
}

export async function translateSelection(request: TranslationRequest): Promise<TranslationResult> {
  const { Translator, LanguageDetector } = globalThis as TranslationApis
  if (!Translator) return { error: 'unsupported' }
  const { text, signal } = request
  const options: SessionOptions = {
    signal,
    monitor(target) {
      target.addEventListener(
        'downloadprogress',
        event => {
          const progress = event as ProgressEvent
          if (!signal.aborted && progress.loaded < 1) request.onProgress(Math.round(progress.loaded * 100))
        },
        { signal },
      )
    },
  }

  let sourceLanguage = request.source
  if (!sourceLanguage) {
    let detected = await detectLanguage(LanguageDetector, text, options).catch(() => undefined)
    // Chrome can expose Translator without a detector model. Its extension
    // language detector also works locally, without a model download.
    if (!signal.aborted && (!detected || detected === 'und')) {
      try {
        detected = (await chrome.i18n.detectLanguage(text)).languages[0]?.language
      } catch {
        return { error: 'chooseSource' }
      }
    }
    if (signal.aborted) return { error: 'chooseSource' }
    sourceLanguage = detected?.toLowerCase().split('-')[0] ?? ''
    if (!translationLanguages.some(language => language === sourceLanguage)) return { error: 'chooseSource' }
  }
  let targetLanguage = request.target
  if (request.autoTarget && sourceLanguage === targetLanguage) targetLanguage = sourceLanguage === 'zh' ? 'en' : 'zh'
  if (sourceLanguage === targetLanguage) return { error: 'same' }

  const pair = { sourceLanguage, targetLanguage }
  // Expose the detected language before creating the translator. If a long detector
  // download used up transient activation, Retry can now start directly with this pair.
  request.onPair(pair)
  try {
    const availability = await Translator.availability(pair)
    signal.throwIfAborted()
    if (availability === 'unavailable') return { error: 'pair' }
    if (availability !== 'available') request.onProgress(0)
    const create = () => Translator.create({ ...pair, ...options })
    const translator = await create().catch(async (error: unknown) => {
      // Chrome can report NotSupportedError on cold start just as the installed
      // pack becomes available. Retry once only for a confirmed local pair.
      if (signal.aborted || !(error instanceof DOMException) || error.name !== 'NotSupportedError') throw error
      if ((await Translator.availability(pair)) !== 'available') throw error
      signal.throwIfAborted()
      return create()
    })
    try {
      signal.throwIfAborted()
      request.onProgress(100)
      const result = await translator.translate(text, { signal })
      return result.trim() ? { text: result } : { error: 'failed' }
    } finally {
      translator.destroy()
    }
  } catch (error) {
    return { error: error instanceof DOMException && error.name === 'NotAllowedError' ? 'activation' : 'failed' }
  }
}
