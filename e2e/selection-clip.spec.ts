import { test, expect } from './fixtures'
import { clearLibrary, ensureServiceWorker, getEntries, getCapturePageUrl, selectText, selectUntilMenu, stopServiceWorker, textContrast, waitForClipToast } from './helpers'

test.describe('selection clip (capture.md §6.1, extension.md §2.1)', () => {
  test.beforeEach(async ({ context }) => {
    await clearLibrary(context)
  })

  test('the menu offers clip, screenshot and translate, in that order, icon-only with readable names (visual.md §3, RV-CAP-12)', async ({ page }) => {
    test.slow()
    await page.goto(`${getCapturePageUrl()}?token=abc&utm_source=rss`)
    const menu = await selectUntilMenu(page, '#intro-p')

    const actions = menu.locator('.ann-menu-action')
    await expect(actions).toHaveCount(3)
    await expect(actions.nth(0)).toHaveAccessibleName('剪藏')
    await expect(actions.nth(1)).toHaveAccessibleName('截图')
    await expect(actions.nth(2)).toHaveAccessibleName('翻译')
    await expect(actions.nth(0)).toHaveAttribute('title', '剪藏')

    await actions.nth(0).click()
    const toast = await waitForClipToast(page)
    await expect(toast).toContainText('已剪藏')
    await expect(toast.getByRole('button', { name: '撤销' })).toBeVisible()
    await expect(toast.getByRole('button', { name: '编辑' })).toBeVisible()

    const entries = await getEntries(page.context())
    expect(entries).toHaveLength(1)
    const entry = entries[0]!
    expect(entry.type).toBe('clip')
    // markdown conversion kept emphasis and resolved the link absolutely
    expect(entry.content).toContain('**base × 2^n**')
    expect(entry.content).toContain('https://engineering.example.com/jitter')
    expect(entry.content).toContain('random factor between 0 and 1')
    // context contains the selection's sentence
    expect(entry.context).toContain('saturated')
    // token-shaped query params never survive the save (capture.md §5)
    expect(entry.sourceUrl).not.toContain('token=')
    expect(entry.sourceUrl).toContain('utm_source=rss')
    // type presets attached the page title
    expect(entry.properties['title']).toBe('Backoff and retry — capture fixture')
  })

  test('undo deletes the entry that was just saved', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    const menu = await selectUntilMenu(page, '#intro-p')
    await menu.locator('.ann-menu-action').nth(0).click()
    const toast = await waitForClipToast(page)
    await toast.getByRole('button', { name: '撤销' }).click()
    await expect(page.locator('[data-ann-ui="clip-toast"] .ann-clip-toast-undone')).toBeVisible()
    await expect.poll(() => getEntries(page.context())).toHaveLength(0)
    const sw = await ensureServiceWorker(page.context())
    await expect
      .poll(() =>
        sw.evaluate(async () => {
          const metrics = (await chrome.storage.local.get('annhub.metrics'))['annhub.metrics'] as Record<string, Record<string, { byProps: Record<string, number> }>>
          return Object.values(metrics?.['capture.undone'] ?? {})
            .flatMap(day => Object.keys(day.byProps))
            .some(key => key.includes('type=clip') && key.includes('via=menu'))
        }),
      )
      .toBe(true)
  })

  test('the toast’s undo and edit are real targets, and the quick edit shows the title from its start', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    // a title long enough that its end would scroll the start out of the box
    await page.evaluate(() => {
      document.title = 'Why retries need jitter and a budget before the outage spreads — engineering.example.com'
    })
    const menu = await selectUntilMenu(page, '#intro-p')
    await menu.locator('.ann-menu-action').nth(0).click()
    const toast = await waitForClipToast(page)

    const buttons = await toast.locator('button').evaluateAll(buttons =>
      buttons.map(button => {
        const box = button.getBoundingClientRect()
        return { name: button.textContent?.trim(), height: box.height, rightOfCard: Math.round(box.right) }
      }),
    )
    expect(buttons.map(button => button.name)).toEqual(['撤销', '编辑'])
    for (const button of buttons) expect(button.height, `${button.name} is a 24px target`).toBeGreaterThanOrEqual(24)

    await toast.getByRole('button', { name: '编辑' }).click()
    const bubble = page.locator('[data-ann-ui="clip-edit"]')
    await expect(bubble).toBeVisible()
    const title = bubble.locator('input').nth(0)
    await expect(title).toBeFocused()
    expect(await title.evaluate(input => input.scrollLeft), 'the title box shows its beginning').toBe(0)
    await bubble.getByRole('button', { name: '完成' }).click()
    await expect(bubble).not.toBeVisible()
  })

  test('the quick edit bubble edits title, tags and note on the saved entry', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    const menu = await selectUntilMenu(page, '#intro-p')
    await menu.locator('.ann-menu-action').nth(0).click()
    const toast = await waitForClipToast(page)
    await toast.getByRole('button', { name: '编辑' }).click()

    const bubble = page.locator('[data-ann-ui="clip-edit"]')
    await expect(bubble).toBeVisible()
    await bubble.locator('input').nth(1).fill('retry, backoff')
    await bubble.locator('textarea').fill('对照复盘文档')
    await bubble.getByRole('button', { name: '完成' }).click()
    await expect(bubble).not.toBeVisible()

    await expect
      .poll(() => getEntries(page.context()), { timeout: 15_000 })
      .toMatchObject([
        expect.objectContaining({
          type: 'clip',
          note: '对照复盘文档',
          properties: expect.objectContaining({ tags: ['retry', 'backoff'] }),
        }),
      ])
    // the tags are a property edit like one in the drawer (metrics.md §9, M-20); the untouched title is not sent, so not counted
    const sw = await ensureServiceWorker(page.context())
    await expect
      .poll(() =>
        sw.evaluate(async () => {
          const metrics = (await chrome.storage.local.get('annhub.metrics'))['annhub.metrics'] as Record<string, Record<string, { byProps: Record<string, number> }>>
          const merged: Record<string, number> = {}
          for (const day of Object.values(metrics?.['entry.property_edited'] ?? {}))
            for (const [key, count] of Object.entries(day.byProps)) merged[key] = (merged[key] ?? 0) + count
          return merged
        }),
      )
      .toEqual({ 'property_type=list|scope=builtin': 1 })
  })

  test('a real triple-click keeps the context to that paragraph alone (RV-CAP-07)', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    // Chrome ends a triple-click selection at the very start of the next block
    // at the start of the line: the middle of this paragraph is a link, and a triple-click on it would follow it
    await page.locator('#intro-p').click({ clickCount: 3, position: { x: 24, y: 10 } })
    const menu = page.locator('[data-ann-ui="selection-menu"]')
    await expect(menu).toBeVisible({ timeout: 8_000 })
    await menu.locator('.ann-menu-action').nth(0).click()
    await waitForClipToast(page)
    const entry = (await getEntries(page.context()))[0]!
    const paragraph = (await page.locator('#intro-p').innerText()).replace(/\s+/g, ' ').trim()
    expect(entry.context?.replace(/\s+/g, ' ').trim()).toBe(paragraph)
    // nothing of the share bar or the next section came along
    expect(entry.context).not.toContain('Share')
    expect(entry.context).not.toContain('Exponential backoff')
  })

  test('the quick edit bubble still saves after the service worker was recycled (RV-BG-02)', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    const menu = await selectUntilMenu(page, '#intro-p')
    await menu.locator('.ann-menu-action').nth(0).click()
    const toast = await waitForClipToast(page)
    await toast.getByRole('button', { name: '编辑' }).click()
    const bubble = page.locator('[data-ann-ui="clip-edit"]')
    await expect(bubble).toBeVisible()

    // MV3 recycles the worker after ~30 s idle — long before a note is typed
    await stopServiceWorker(page.context(), page)
    await bubble.locator('textarea').fill('note typed after the restart')
    await bubble.getByRole('button', { name: '完成' }).click()
    await expect(bubble).not.toBeVisible()
    await expect.poll(async () => (await getEntries(page.context()))[0]?.note, { timeout: 15_000 }).toBe('note typed after the restart')
  })

  test('quick edit reports tags beyond the length and count limits (RV-CAP-03)', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    const menu = await selectUntilMenu(page, '#intro-p')
    await menu.locator('.ann-menu-action').nth(0).click()
    const toast = await waitForClipToast(page)
    await toast.getByRole('button', { name: '编辑' }).click()
    const bubble = page.locator('[data-ann-ui="clip-edit"]')
    const tags = bubble.locator('input').nth(1)
    await tags.fill('x'.repeat(33))
    await bubble.getByRole('button', { name: '完成' }).click()
    await expect(bubble.locator('.ann-clip-edit-error')).toContainText('32')
    await expect(bubble).toBeVisible()
    await tags.fill(Array.from({ length: 21 }, (_, i) => `tag${i}`).join(', '))
    await bubble.getByRole('button', { name: '完成' }).click()
    await expect(bubble.locator('.ann-clip-edit-error')).toContainText('20')
    await expect(bubble).toBeVisible()
    await page.close()
  })

  test('capture duration runs from the user trigger to the committed write, in fine buckets (RV-CAP-10, metrics.md §9)', async ({ page, extensionId }) => {
    await page.goto(`chrome-extension://${extensionId}/sample.html`)
    const save = (id: string, startedAt: number) =>
      page.evaluate(
        payload =>
          chrome.runtime.sendMessage({
            type: 'SAVE_CLIP',
            draft: {
              id: payload.id,
              content: 'A saved clip with enough text.',
              sourceUrl: 'https://example.com/duration',
              properties: { title: 'Duration check' },
              via: 'menu',
              startedAt: payload.startedAt,
            },
          }),
        { id, startedAt },
      )
    // triggered 20 s ago: the whole wait counts, and lands in the slowest bucket
    expect((await save('ent_duration_slow', Date.now() - 20_000)).success).toBe(true)
    // triggered just now: a local write, in one of the fast buckets
    expect((await save('ent_duration_fast', Date.now())).success).toBe(true)
    const durations = () =>
      page.evaluate(async () => {
        const metrics = (await chrome.storage.local.get('annhub.metrics'))['annhub.metrics'] as Record<string, Record<string, { byProps: Record<string, number> }>>
        return Object.values(metrics?.['capture.saved'] ?? {}).flatMap(day => Object.keys(day.byProps).map(key => /duration=([^|]+)/.exec(key)?.[1]))
      })
    await expect.poll(durations).toContain('>=5s')
    await expect.poll(async () => (await durations()).some(bucket => bucket === '<150ms' || bucket === '150-300ms' || bucket === '300-600ms')).toBe(true)
  })

  test('the menu hugs the selection inside a narrow column, including after that column scrolls', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('http://localhost:8173/columns.html')
    await page.locator('#tweet-text').evaluate(element => element.scrollIntoView({ block: 'center' }))
    const scrolled = await page.evaluate(() => ({ column: document.querySelector('#column')!.scrollTop, window: window.scrollY }))
    expect(scrolled.column).toBeGreaterThan(400)
    expect(scrolled.window).toBe(0)

    const hugs = async (selector: string) => {
      const menu = await selectUntilMenu(page, selector)
      await page.waitForTimeout(150)
      const boxes = await page.evaluate(sel => {
        const menuBox = document.querySelector('[data-ann-ui="selection-menu"]')!.getBoundingClientRect()
        const textBox = document.querySelector(sel)!.getBoundingClientRect()
        const columnBox = document.querySelector('#column')!.getBoundingClientRect()
        const sideBox = document.querySelector('#sidebar')!.getBoundingClientRect()
        return { menu: menuBox, text: textBox, column: columnBox, side: sideBox }
      }, selector)
      expect(boxes.menu.left, selector).toBeLessThan(boxes.text.right)
      expect(boxes.menu.right, selector).toBeGreaterThan(boxes.text.left)
      const above = boxes.menu.bottom <= boxes.text.top + 8
      const below = boxes.menu.top >= boxes.text.bottom - 8
      expect(above || below, selector).toBe(true)
      expect(boxes.menu.left, selector).toBeGreaterThanOrEqual(boxes.column.left - 1)
      expect(boxes.menu.right, selector).toBeLessThanOrEqual(boxes.column.right + 1)
      expect(boxes.menu.right, selector).toBeLessThanOrEqual(boxes.side.left + 1)
      await menu.locator('.ann-menu-action').first().click({ trial: true })
    }

    await hugs('#tweet-text')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-ann-ui="selection-menu"]')).toHaveCount(0)
    await hugs('#end-line')
  })

  test('a whitespace-only selection never shows the menu', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    await page.waitForLoadState('networkidle')
    await selectText(page, '#blank-target')
    await page.waitForTimeout(600)
    await expect(page.locator('[data-ann-ui="selection-menu"]')).toHaveCount(0)
  })

  test('the consequence card floats outside the menu, inside the viewport, never over the selection (extension.md §2.1)', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 })
    await page.goto(getCapturePageUrl())
    const menu = await selectUntilMenu(page, '#intro-p')
    await menu.locator('.ann-menu-clip').hover()
    const tip = menu.locator('.ann-menu-tip')
    await expect(tip).toContainText('剪藏')
    await expect(tip.locator('.ann-menu-tip-desc')).toContainText('资料库')
    await page.waitForTimeout(150)

    const boxes = await page.evaluate(() => {
      const host = document.querySelector('[data-ann-ui="selection-menu"]')!
      const tipEl = host.querySelector('.ann-menu-tip')!
      const line = document.querySelector('#intro-p')!
      const rect = (el: Element) => {
        const box = el.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, left: box.left, right: box.right }
      }
      return { menu: rect(host), tip: rect(tipEl), line: rect(line), viewport: { width: innerWidth, height: innerHeight } }
    })
    const outside = boxes.tip.bottom <= boxes.menu.top + 0.5 || boxes.tip.top >= boxes.menu.bottom - 0.5
    expect(outside, 'the card sits outside the menu, on the side away from the selection').toBe(true)
    expect(boxes.tip.left, 'left-aligned with the menu').toBeCloseTo(boxes.menu.left, 0)
    expect(boxes.tip.top).toBeGreaterThanOrEqual(0)
    expect(boxes.tip.bottom).toBeLessThanOrEqual(boxes.viewport.height)
    expect(boxes.tip.right).toBeLessThanOrEqual(boxes.viewport.width)
    const overlap = !(boxes.tip.bottom <= boxes.line.top || boxes.line.bottom <= boxes.tip.top || boxes.tip.right <= boxes.line.left || boxes.line.right <= boxes.tip.left)
    expect(overlap, 'never over the selected text').toBe(false)
  })

  test('the countdown bar holds with the toast while the pointer rests on it (extension.md §3)', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    const menu = await selectUntilMenu(page, '#intro-p')
    await menu.locator('.ann-menu-action').nth(0).click()
    const toast = await waitForClipToast(page)
    const fill = toast.locator('.ann-clip-toast-tbar i')
    const scaleX = async (): Promise<number> =>
      fill.evaluate(el => {
        const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform)
        return matrix.a
      })
    await page.waitForTimeout(120)
    const running = await scaleX()
    await page.waitForTimeout(700)
    expect(await scaleX(), 'the bar runs down with the timer').toBeLessThan(running)

    await toast.hover()
    await page.waitForTimeout(2600)
    const held = await scaleX()
    await expect(toast).toBeVisible()
    await page.waitForTimeout(500)
    expect(await scaleX(), 'the bar stops while the user is on the toast').toBeCloseTo(held, 3)

    await page.mouse.move(40, 60)
    await expect(toast).not.toBeVisible({ timeout: 5000 })
  })

  test('the tag field commits chips by keyboard and refuses what the property refuses (extension.md §3)', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    const menu = await selectUntilMenu(page, '#intro-p')
    await menu.locator('.ann-menu-action').nth(0).click()
    const toast = await waitForClipToast(page)
    await toast.getByRole('button', { name: '编辑' }).click()

    const bubble = page.locator('[data-ann-ui="clip-edit"]')
    const tags = bubble.locator('.ann-clip-edit-tags input')
    await tags.click()
    await tags.pressSequentially('retry')
    await page.keyboard.press('Enter')
    await tags.pressSequentially('streams,')
    await expect(bubble.locator('.ann-clip-edit-chip')).toHaveText(['retry', 'streams'])

    await page.keyboard.press('Backspace')
    await expect(bubble.locator('.ann-clip-edit-chip')).toHaveText(['retry'])

    await tags.pressSequentially('x'.repeat(33))
    await page.keyboard.press('Enter')
    await expect(bubble.locator('.ann-clip-edit-error')).toContainText('32')
    await expect(bubble.locator('.ann-clip-edit-chip')).toHaveText(['retry'])
    await expect(tags).toHaveValue('x'.repeat(33))

    await tags.fill('')
    await tags.pressSequentially('final')
    await bubble.getByRole('button', { name: '完成' }).click()
    await expect(bubble).not.toBeVisible()
    await expect
      .poll(() => getEntries(page.context()), { timeout: 15_000 })
      .toMatchObject([expect.objectContaining({ properties: expect.objectContaining({ tags: ['retry', 'final'] }) })])
  })

  test('the quick edit fields paint their own surface in both appearances (visual.md §2)', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    const menu = await selectUntilMenu(page, '#intro-p')
    await menu.locator('.ann-menu-action').nth(0).click()
    const toast = await waitForClipToast(page)
    await toast.getByRole('button', { name: '编辑' }).click()
    const bubble = page.locator('[data-ann-ui="clip-edit"]')
    await expect(bubble).toBeVisible()
    // a field that fell back to the browser's white face carries light text on
    // it in the dark set and the ratio collapses (真机验收：标题与备注曾是白底浅字)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      for (const field of [bubble.locator('input').nth(0), bubble.locator('.ann-clip-edit-tags input'), bubble.locator('textarea')]) {
        for (const ratio of await textContrast(field)) expect(ratio, `a typing field's text (${scheme})`).toBeGreaterThanOrEqual(4.5)
      }
    }
    await page.keyboard.press('Escape')
  })

  test('the toast pill reads the same under light and dark systems (visual.md §2)', async ({ page }) => {
    await page.goto(getCapturePageUrl())
    const menu = await selectUntilMenu(page, '#intro-p')
    await menu.locator('.ann-menu-action').nth(0).click()
    const toast = await waitForClipToast(page)
    const read = async (): Promise<{ bg: string; text: string; ratios: number[] }> => {
      const styles = await toast.evaluate(node => {
        const bar = node.querySelector<HTMLElement>('.ann-clip-toast')!
        const label = node.querySelector<HTMLElement>('.ann-clip-toast-row span:not(.ann-clip-toast-icon)')!
        return { bg: getComputedStyle(bar).backgroundColor, text: getComputedStyle(label).color }
      })
      return { ...styles, ratios: await textContrast(toast.locator('.ann-clip-toast-row button')) }
    }
    await page.emulateMedia({ colorScheme: 'light' })
    const light = await read()
    await page.emulateMedia({ colorScheme: 'dark' })
    const dark = await read()
    expect(light.bg).toBe('rgb(27, 31, 42)')
    expect(dark.bg).toBe(light.bg)
    expect(dark.text).toBe(light.text)
    for (const ratio of light.ratios) expect(ratio, 'an action on the toast').toBeGreaterThanOrEqual(4.5)
  })
})
