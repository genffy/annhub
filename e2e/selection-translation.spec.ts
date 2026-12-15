import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { clearLibrary, getCapturePageUrl, getEntries, selectUntilMenu } from './helpers'

// The isolated content script cannot see page-world mocks. Stub just the
// browser APIs in that world so CI never needs a language pack download.
async function installTranslationApis(page: Page, extensionId: string, expression: string): Promise<void> {
  const client = await page.context().newCDPSession(page)
  let contextId: number | undefined
  client.on('Runtime.executionContextCreated', ({ context }) => {
    if (context.origin === `chrome-extension://${extensionId}`) contextId = context.id
  })
  await client.send('Runtime.enable')
  if (!contextId) throw new Error('Missing AnnHub content script')
  const { exceptionDetails } = await client.send('Runtime.evaluate', { contextId, expression })
  await client.detach()
  expect(exceptionDetails).toBeUndefined()
}

test('keyboard translation renders plain text, only copies on trusted input, and leaves the library untouched', async ({ page, context, extensionId }) => {
  await clearLibrary(context)
  await page.goto(getCapturePageUrl())
  const menu = await selectUntilMenu(page, '#intro-p')
  const original = await page.evaluate(() => getSelection()!.toString().trim())
  await installTranslationApis(
    page,
    extensionId,
    `
    globalThis.LanguageDetector = {
      availability: async () => 'available',
      create: async () => ({ detect: async () => [{detectedLanguage:'en'}], destroy() {} })
    }
    globalThis.Translator = {
      availability: async () => 'available',
      create: async ({sourceLanguage, targetLanguage}) => ({
        translate: async text => sourceLanguage + ' → ' + targetLanguage + ' <b>' + text + '</b>',
        destroy() {}
      })
    }
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async text => { document.body.dataset.copied = text }
    }})
  `,
  )
  const action = menu.getByRole('menuitem', { name: '翻译' })
  await action.evaluate(button => (button as HTMLButtonElement).click())
  const dialog = page.getByRole('dialog', { name: '本机翻译' })
  await expect(dialog).toHaveCount(0)
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab')
  await expect(action).toBeFocused()
  await expect(menu.locator('.ann-menu-tip')).toContainText('在本机翻译')
  await page.keyboard.press('Enter')
  await expect(menu).toHaveCount(0)
  await expect(dialog.locator('.ann-tr-original')).toHaveText(original)
  await expect(dialog.getByRole('combobox', { name: '原文语言' })).toHaveValue('en')
  await expect(dialog.getByRole('combobox', { name: '目标语言' })).toHaveValue('zh')
  const translation = `en → zh <b>${original}</b>`
  await expect(dialog.locator('.ann-tr-result')).toHaveText(translation)
  await expect(dialog.locator('b')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '重试' })).toBeHidden()
  const copy = dialog.getByRole('button', { name: '复制译文' })
  await copy.evaluate(button => (button as HTMLButtonElement).click())
  expect(await page.locator('body').getAttribute('data-copied')).toBeNull()
  await copy.click()
  await expect(dialog.getByRole('status')).toHaveText('已复制')
  await expect(page.locator('body')).toHaveAttribute('data-copied', translation)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(await getEntries(context)).toHaveLength(0)
})

test('retry after a failure and cancel during download without reviving a dismissed panel', async ({ page, extensionId }) => {
  await page.goto(getCapturePageUrl())
  const menu = await selectUntilMenu(page, '#intro-p')
  await installTranslationApis(
    page,
    extensionId,
    `
    globalThis.LanguageDetector = {
      availability: async () => 'available',
      create: async () => ({ detect: async () => [{detectedLanguage:'en'}], destroy() {} })
    }
    let attempt = 0
    globalThis.Translator = {
      availability: async () => 'downloadable',
      create: async ({monitor, signal}) => {
        if (!attempt++) throw new Error('Private diagnostic')
        const target = new EventTarget()
        monitor(target)
        target.dispatchEvent(Object.assign(new Event('downloadprogress'), {loaded: 0.4}))
        await new Promise(resolve => signal.addEventListener('abort', resolve))
        return { translate: async () => 'late', destroy() { document.body.dataset.released = 'yes' } }
      }
    }
  `,
  )
  await menu.getByRole('menuitem', { name: '翻译' }).click()
  const dialog = page.getByRole('dialog', { name: '本机翻译' })
  await expect(dialog.getByRole('status')).toContainText('翻译失败')
  await expect(dialog).not.toContainText('Private diagnostic')
  await expect(dialog.getByRole('button', { name: '复制译文' })).toBeHidden()
  await dialog.getByRole('button', { name: '重试' }).click()
  await expect(dialog.getByRole('status')).toContainText('40%')
  await page.mouse.click(4, 4)
  await expect(page.locator('body')).toHaveAttribute('data-released', 'yes')
  await expect(dialog).toHaveCount(0)
})

test.describe('English interface', () => {
  test.use({ uiLocale: 'en-US' })
  test('an unsupported browser keeps the original and offers a close button', async ({ page, extensionId }) => {
    await page.goto(getCapturePageUrl())
    const menu = await selectUntilMenu(page, '#intro-p')
    await installTranslationApis(page, extensionId, 'globalThis.Translator = undefined')
    await menu.getByRole('menuitem', { name: 'Translate' }).click()
    const dialog = page.getByRole('dialog', { name: 'On-device translation' })
    await expect(dialog.getByRole('status')).toContainText('unavailable')
    await expect(dialog.locator('.ann-tr-original')).toContainText('random factor')
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toHaveCount(0)
  })
})
