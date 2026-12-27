import { fileURLToPath } from 'node:url'
import { test, expect } from './fixtures'
import { clearLibrary, getEntries, triggerScreenshot } from './helpers'

test.beforeEach(async ({ context, page }) => {
  await clearLibrary(context)
  // Both the capture and the tab opened by the library stay on this fixture.
  await context.route('https://www.youtube.com/**', route => route.fulfill({ path: fileURLToPath(new URL('./youtube-watch.html', import.meta.url)), contentType: 'text/html' }))
  await page.goto('https://www.youtube.com/watch?v=Frame_01-ab&list=queue&t=90s')
  const player = page.locator('video')
  await expect.poll(() => player.evaluate((el: HTMLVideoElement) => !el.seeking && el.readyState >= 2 && el.currentTime === 1.25)).toBe(true)
})

test('a screenshot links back to the captured YouTube second, even after switching videos in the editor', async ({ context, page, extensionId }) => {
  const link = 'https://www.youtube.com/watch?v=Frame_01-ab&list=queue&t=1s'

  await triggerScreenshot(page)
  await expect(page.locator('[data-ann-ui="screenshot-session"]')).toBeVisible()
  await page.mouse.move(30, 30)
  await page.mouse.down()
  await page.mouse.move(600, 310, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('[data-ann-ui="shot-confirm-bar"]')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-ann-ui="screenshot-preview"]')).toBeVisible()

  await page.evaluate(() => {
    history.replaceState(null, '', '/watch?v=Frame_02-cd')
    document.title = 'Next video'
    document.querySelector('h1')!.textContent = 'Next lesson'
    document.querySelector('#channel-name a')!.textContent = 'Another channel'
    document.querySelector('video')!.remove()
  })
  await page.locator('[data-ann-ui="screenshot-save"]').click()
  await expect(page.locator('[data-ann-ui="screenshot-session"]')).toHaveCount(0)
  const entries = await getEntries(context)
  expect(entries).toHaveLength(1)
  expect(entries[0]).toMatchObject({
    type: 'screenshot',
    sourceUrl: link,
    sourceHost: 'youtube.com',
    properties: { title: 'Drawing a parabola', channel: 'Math workshop', video: 'Frame_01-ab', timestamp: 1 },
  })

  await page.goto(`chrome-extension://${extensionId}/library.html#/all?e=${entries[0]!.id}`)
  const back = page.getByRole('link', { name: '回到来源' })
  await expect(back).toHaveAttribute('href', link)
  const [opened] = await Promise.all([context.waitForEvent('page'), back.click()])
  await expect(opened).toHaveURL(link)
})

test('an offline element shot keeps second zero and omits a missing channel', async ({ context, page }) => {
  await context.setOffline(true)
  const player = page.locator('video')
  await player.evaluate((el: HTMLVideoElement) => {
    document.querySelector('#owner')!.remove()
    el.currentTime = 0
  })
  await expect.poll(() => player.evaluate((el: HTMLVideoElement) => !el.seeking && el.readyState >= 2 && el.currentTime === 0)).toBe(true)
  await triggerScreenshot(page)
  await expect(page.locator('[data-ann-ui="screenshot-session"]')).toBeVisible()
  const box = (await player.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator('[data-ann-ui="screenshot-preview"]')).toBeVisible()
  await page.locator('[data-ann-ui="screenshot-save"]').click()
  await expect(page.locator('[data-ann-ui="screenshot-session"]')).toHaveCount(0)
  const [shot] = await getEntries(context)
  expect(shot!.sourceUrl).toBe('https://www.youtube.com/watch?v=Frame_01-ab&list=queue&t=0s')
  expect(shot!.properties).toEqual({ title: 'Drawing a parabola', video: 'Frame_01-ab', timestamp: 0 })
})
