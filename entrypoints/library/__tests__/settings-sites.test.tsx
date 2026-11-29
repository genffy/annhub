import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type ExtensionSettings, type SettingsPatch } from '../../../core/settings'
import { BlockSitesRows } from '../settings-sites'
import { uiText } from '../ui-text'

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function submitForm(form: HTMLFormElement): void {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

describe('BlockSitesRows (extension.md §2.5)', () => {
  it('keeps the draft and shows saveFailed when patching fails, then clears on a succeeding retry', async () => {
    const patch = vi.fn<(next: SettingsPatch) => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const settings: ExtensionSettings = { ...DEFAULT_SETTINGS, blockAllowedSites: [], blockDisabledSites: ['old.example'] }

    act(() => {
      root.render(<BlockSitesRows settings={settings} patch={patch} />)
    })

    const input = host.querySelector<HTMLInputElement>('[data-testid="allowed-sites-input"]')!
    const form = host.querySelector<HTMLFormElement>('form.sites-add')!

    // invalid input marks aria-invalid and never calls patch
    act(() => {
      setInputValue(input, 'https://bad.example/path')
      submitForm(form)
    })
    expect(patch).not.toHaveBeenCalled()
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(host.querySelector('[data-testid="allowed-sites-error"]')?.textContent).toBe(uiText('settings.error.invalidSite'))

    // valid input whose save fails preserves the draft and reports saveFailed
    await act(async () => {
      setInputValue(input, 'www.News.Example.com')
    })
    await act(async () => {
      submitForm(form)
      await Promise.resolve()
    })
    expect(patch).toHaveBeenCalledTimes(1)
    expect(patch).toHaveBeenLastCalledWith({ blockAllowedSites: ['news.example.com'] })
    expect(input.value).toBe('www.News.Example.com')
    expect(input.getAttribute('aria-invalid')).toBeNull()
    expect(host.querySelector('[data-testid="allowed-sites-error"]')?.textContent).toBe(uiText('toast.saveFailed'))

    // retrying succeeds and clears both the draft and the alert
    await act(async () => {
      submitForm(form)
      await Promise.resolve()
    })
    expect(patch).toHaveBeenCalledTimes(2)
    expect(input.value).toBe('')
    expect(host.querySelector('[data-testid="allowed-sites-error"]')).toBeNull()
  })

  it('skips duplicate www variants and surfaces failure when removing a disabled site fails', async () => {
    const patch = vi.fn<(next: SettingsPatch) => Promise<boolean>>().mockResolvedValueOnce(false)
    const settings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      blockAllowedSites: ['example.com'],
      blockDisabledSites: ['blocked.example'],
    }

    act(() => {
      root.render(<BlockSitesRows settings={settings} patch={patch} />)
    })

    const input = host.querySelector<HTMLInputElement>('[data-testid="allowed-sites-input"]')!
    const form = host.querySelector<HTMLFormElement>('form.sites-add')!

    // www.example.com is already listed as example.com: clears input without writing
    await act(async () => {
      setInputValue(input, 'www.example.com')
    })
    await act(async () => {
      submitForm(form)
      await Promise.resolve()
    })
    expect(patch).not.toHaveBeenCalled()
    expect(input.value).toBe('')

    // a failed removal on the disabled list surfaces an alert instead of failing silently
    const removeButton = host.querySelector<HTMLButtonElement>('[data-testid="disabled-sites-list"] button')!
    await act(async () => {
      removeButton.click()
      await Promise.resolve()
    })
    expect(patch).toHaveBeenCalledWith({ blockDisabledSites: [] })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(uiText('toast.saveFailed'))
  })
})
