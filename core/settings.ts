/**
 * Preference layer C (storage.md §2): the interface and capture preferences, their defaults and the
 * validation every stored value and every patch passes. Entries and images live in IndexedDB and never
 * here. This file is the schema only; the service worker keeps the values in chrome.storage
 * (background-service/settings-storage.ts), and the pages read the types.
 */
import { HIGHLIGHT_COLORS, type HighlightColor } from './types'
import {
  ANNOTATION_COLORS,
  BEAUTIFY_BACKGROUND_IDS,
  BEAUTIFY_RADII,
  DEFAULT_BEAUTIFY,
  DEFAULT_RATIO_PRESETS,
  PADDING_PX,
  RATIO_PRESETS,
  type BeautifyBackground,
  type BeautifyPadding,
} from './screenshot-options'

export interface ExtensionSettings {
  /** Block-clip hover entry: default on, globally switchable (capture.md §6.2). */
  blockEntryEnabled: boolean
  /** Hosts where the hover entry is disabled from the capsule's "更多" menu. */
  blockDisabledSites: string[]
  /** Hosts the hover entry is confined to: a non-empty list hides it everywhere else (extension.md §2.1). */
  blockAllowedSites: string[]
  /** DOM anonymization at the start of a screenshot session (screenshot.md §3). */
  anonymizeDefault: boolean
  /** Which identity elements anonymization covers: avatars, and names with their handles (screenshot.md §3). */
  anonymizeAvatars: boolean
  anonymizeNames: boolean
  /** Default highlight color for new marks in the reading view (entry.md §4.3). */
  defaultHighlightColor: HighlightColor
  /** Screenshot download format + quality (screenshot.md §4.2). */
  downloadFormat: 'png' | 'jpeg' | 'webp'
  downloadQuality: number
  /** Markdown downloads (download.md §4.1): one browser-download folder, or one ZIP. */
  downloadForm: 'folder' | 'zip'
  /** Markdown downloads fetch the page's media too (download.md §4.1); off writes Markdown only. */
  downloadMedia: boolean
  /** Brand watermark on copy/download only (screenshot.md §4.3). */
  watermark: {
    enabled: boolean
    text: string
    image?: string
    position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
    size: 'small' | 'medium' | 'large'
    opacity: number
  }
  /** Ratio presets shown on the selection bar (screenshot.md §1.3). */
  ratioPresets: string[]
  /** Recording preferences (annotate.md §2–3): the popup's last microphone choice and the cursor highlight. */
  recording: {
    withMic: boolean
    cursorHighlight: {
      enabled: boolean
      shape: 'ring' | 'rounded' | 'diamond'
      color: string
    }
  }
  /** Beautify defaults for copy/download (screenshot.md §4.4). */
  beautify: {
    enabled: boolean
    background: BeautifyBackground
    padding: BeautifyPadding
    radius: number
    shadow: boolean
  }
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  blockEntryEnabled: true,
  blockDisabledSites: [],
  blockAllowedSites: [],
  anonymizeDefault: true,
  anonymizeAvatars: true,
  anonymizeNames: true,
  defaultHighlightColor: 'yellow',
  downloadFormat: 'png',
  downloadQuality: 0.9,
  downloadForm: 'folder',
  downloadMedia: true,
  watermark: {
    enabled: false,
    text: '',
    position: 'bottom-right',
    size: 'medium',
    opacity: 0.7,
  },
  ratioPresets: [...DEFAULT_RATIO_PRESETS],
  recording: {
    withMic: false,
    cursorHighlight: {
      enabled: false,
      shape: 'ring',
      color: '#e5484d',
    },
  },
  beautify: {
    enabled: DEFAULT_BEAUTIFY.enabled,
    background: DEFAULT_BEAUTIFY.background,
    padding: DEFAULT_BEAUTIFY.padding,
    radius: DEFAULT_BEAUTIFY.radius,
    shadow: DEFAULT_BEAUTIFY.shadow,
  },
}

export type SettingsPatch = Partial<Omit<ExtensionSettings, 'watermark' | 'beautify' | 'recording'>> & {
  watermark?: Partial<Omit<ExtensionSettings['watermark'], 'image'>> & { image?: string | null }
  beautify?: Partial<ExtensionSettings['beautify']>
  recording?: { withMic?: boolean; cursorHighlight?: Partial<ExtensionSettings['recording']['cursorHighlight']> }
}

type Check = (value: unknown) => boolean
const boolean: Check = value => typeof value === 'boolean'
const string: Check = value => typeof value === 'string'
const oneOf =
  (choices: readonly unknown[]): Check =>
  value =>
    choices.includes(value)
const between =
  (min: number, max: number): Check =>
  value =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
function bareSettingsHost(host: string): string {
  const lower = host.toLowerCase()
  return lower.startsWith('www.') ? lower.slice(4) : lower
}

/** A host name as the block entry's per-site switch stores it: lower case, no port, at most 253 characters. */
export const isSettingsHost = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 253 &&
  /^[a-z0-9.-]+$/.test(value) &&
  value.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))

/**
 * Turns a user-typed host name (ASCII, uppercase, leading `www.`, or Unicode IDN) into its stored
 * settings host, or `null` when the input is blank, carries a URL scheme/path/port, or is not a host.
 */
export function parseSettingsHost(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (!/[^\u0020-\u007e]/.test(trimmed)) {
    const host = bareSettingsHost(trimmed)
    return isSettingsHost(host) ? host : null
  }
  if (/[\s/:?#@\\[\]%\u3002\uff0e\uff61]/.test(trimmed) || trimmed.startsWith('.') || trimmed.endsWith('.')) return null
  try {
    const url = new URL(`https://${trimmed}`)
    if (url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
    const host = bareSettingsHost(url.hostname)
    return host.includes('xn--') && isSettingsHost(host) ? host : null
  } catch {
    return null
  }
}

/**
 * Whether the block-clip hover entry is off on `pageHost` (`location.hostname`): a non-empty allowed
 * list hides it everywhere else, and a disabled site still wins when listed in both (extension.md §2.1).
 * `www.` and bare hosts match each other (`normalizeHost` strips `www.` when recording a disabled site).
 */
export function isBlockSiteDisabled(pageHost: string, preferences: { blockDisabledSites?: readonly string[]; blockAllowedSites?: readonly string[] }): boolean {
  const target = bareSettingsHost(pageHost)
  const listed = (sites: readonly string[] | undefined) => Boolean(target && sites?.some(site => bareSettingsHost(site) === target))
  const allowed = preferences.blockAllowedSites
  if (allowed !== undefined && allowed.length > 0 && !listed(allowed)) return true
  return listed(preferences.blockDisabledSites)
}
const pngWatermark: Check = value => {
  if (value === undefined) return true
  if (typeof value !== 'string') return false
  const base64 = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)?.[1]
  if (!base64 || base64.length > 700_000) return false
  try {
    const binary = atob(base64)
    return binary.length <= 512 * 1024 && binary.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => binary.charCodeAt(index) === byte)
  } catch {
    return false
  }
}

const recordingChecks: Record<string, Check> = {
  withMic: boolean,
}
const cursorHighlightChecks: Record<string, Check> = {
  enabled: boolean,
  shape: oneOf(['ring', 'rounded', 'diamond']),
  color: value => string(value) && ANNOTATION_COLORS.some(entry => entry.value === value),
}

const rootChecks: Record<string, Check> = {
  blockEntryEnabled: boolean,
  blockDisabledSites: value => Array.isArray(value) && value.every(isSettingsHost),
  blockAllowedSites: value => Array.isArray(value) && value.every(isSettingsHost),
  anonymizeDefault: boolean,
  anonymizeAvatars: boolean,
  anonymizeNames: boolean,
  defaultHighlightColor: oneOf(HIGHLIGHT_COLORS),
  downloadFormat: oneOf(['png', 'jpeg', 'webp']),
  downloadQuality: between(0.5, 1),
  downloadForm: oneOf(['folder', 'zip']),
  downloadMedia: boolean,
  ratioPresets: value => Array.isArray(value) && value.every(item => RATIO_PRESETS.some(preset => preset.id === item)),
}
const watermarkChecks: Record<string, Check> = {
  enabled: boolean,
  text: value => string(value) && (value as string).length <= 40 && !/[\r\n]/.test(value as string),
  image: value => value === null || pngWatermark(value),
  position: oneOf(['top-left', 'top-right', 'bottom-left', 'bottom-right']),
  size: oneOf(['small', 'medium', 'large']),
  opacity: between(0.2, 1),
}
const beautifyChecks: Record<string, Check> = {
  enabled: boolean,
  background: oneOf(BEAUTIFY_BACKGROUND_IDS),
  padding: oneOf(Object.keys(PADDING_PX)),
  radius: oneOf(BEAUTIFY_RADII),
  shadow: boolean,
}

function applyFields<T extends object>(base: T, input: unknown, checks: Record<string, Check>, strict: boolean): T {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    if (strict) throw new Error('SETTINGS_INVALID')
    return base
  }
  const next = { ...base } as Record<string, unknown>
  for (const [key, value] of Object.entries(input)) {
    const check = checks[key]
    if (!check) continue
    if (!check(value)) {
      if (strict) throw new Error('SETTINGS_INVALID')
      continue
    }
    next[key] = key === 'image' && value === null ? undefined : value
  }
  return next as T
}

function applyRecording(base: ExtensionSettings['recording'], patch: unknown, strict: boolean): ExtensionSettings['recording'] {
  if (patch === undefined) return { ...base }
  const next = applyFields(base, patch, recordingChecks, strict)
  const cursorPatch = (patch as { cursorHighlight?: unknown }).cursorHighlight
  return { ...next, cursorHighlight: cursorPatch === undefined ? { ...base.cursorHighlight } : applyFields(base.cursorHighlight, cursorPatch, cursorHighlightChecks, strict) }
}

/**
 * `base` with the valid fields of `input` laid over it; unknown keys are dropped. A stored value is read leniently
 * (`strict` false: an invalid field keeps the base value), a patch strictly (an invalid field throws `SETTINGS_INVALID`).
 */
export function applySettings(base: ExtensionSettings, input: unknown, strict: boolean): ExtensionSettings {
  const root = applyFields(base, input, rootChecks, strict)
  const patch = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
  return {
    ...root,
    watermark: patch.watermark === undefined ? { ...base.watermark } : applyFields(base.watermark, patch.watermark, watermarkChecks, strict),
    beautify: patch.beautify === undefined ? { ...base.beautify } : applyFields(base.beautify, patch.beautify, beautifyChecks, strict),
    recording: applyRecording(base.recording, patch.recording, strict),
  }
}
