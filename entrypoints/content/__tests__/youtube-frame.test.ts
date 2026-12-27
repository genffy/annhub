import { describe, expect, it } from 'vitest'
import { screenshotSource } from '../page-meta'

const watch = 'https://www.youtube.com/watch?v=Frame_01-ab'

function player(seconds = 75.9, duration = 180) {
  const doc = document.implementation.createHTMLDocument('Geometry - YouTube')
  doc.body.innerHTML = '<video></video><div id="movie_player"><video class="html5-main-video"></video></div>'
  const media = doc.querySelector('video.html5-main-video')!
  Object.defineProperties(media, {
    currentTime: { value: seconds },
    duration: { value: duration },
    readyState: { value: 4, configurable: true },
  })
  return { doc, media }
}

describe('YouTube screenshot sources (capture.md §5)', () => {
  it('keeps the playlist, spelling and hash, replacing all old start times with the main player second', () => {
    const { doc } = player()
    doc.head.innerHTML += '<meta property="og:title" content="Page"><meta name="author" content="Fallback">'
    doc.body.insertAdjacentHTML('beforeend', '<ytd-watch-metadata><h1> A\n triangle </h1><div id="owner"><div id="channel-name">One,\n Two</div></div></ytd-watch-metadata>')
    const result = screenshotSource(doc, watch + '&list=a%20b&t=13s&index=2&%74=9#detail')
    expect(result.sourceUrl).toBe(watch + '&list=a%20b&index=2&t=75s#detail')
    expect(result.meta).toMatchObject({ title: 'A triangle', video: 'Frame_01-ab', timestamp: 75, channel: 'One, Two' })
  })

  it.each([
    'https://youtube.com/watch?v=abc',
    'https://m.youtube.com/watch?v=abc',
    'https://youtu.be/abc',
    'https://www.youtube.com/shorts/abc',
    'https://www.youtube.com/embed/abc',
  ])('keeps zero seconds and the origin of %s', url => {
    const { doc } = player(0)
    const result = screenshotSource(doc, url)
    expect(result.sourceUrl).toBe(url + (url.includes('?') ? '&' : '?') + 't=0s')
    expect(result.meta).toEqual({ title: 'Geometry', video: 'abc', timestamp: 0 })
  })

  it('falls back to Open Graph and a single-line channel, clipped at the property limit', () => {
    const { doc } = player()
    doc.head.innerHTML += `<meta property="og:title" content="Area"><meta name="author" content="${'a'.repeat(1001)}">`
    expect(screenshotSource(doc, watch).meta).toMatchObject({ title: 'Area', channel: 'a'.repeat(1000) })
  })

  it.each([
    'https://youtube.com.example.org/watch?v=abc',
    'https://music.youtube.com/watch?v=abc',
    'https://www.youtube.com/',
    'https://www.youtube.com/watch?v=a%2Fb',
    'https://example.org/#part',
    'bad url',
  ])('leaves the ordinary permalink alone for %s', url => {
    expect(screenshotSource(player().doc, url)).toEqual({ sourceUrl: url })
  })

  it.each(['advert', 'live', 'bad time', 'negative', 'seeking', 'loading', 'absent', 'previous video'])('keeps the original link without inventing a timestamp: %s', condition => {
    const { doc, media } = player(condition === 'bad time' ? NaN : condition === 'negative' ? -3 : 4, condition === 'live' ? Infinity : 30)
    if (condition === 'advert') media.parentElement!.className = 'ad-showing'
    if (condition === 'seeking') Object.defineProperty(media, 'seeking', { value: true })
    if (condition === 'loading') Object.defineProperty(media, 'readyState', { value: 0 })
    if (condition === 'absent') media.remove()
    if (condition === 'previous video') doc.body.insertAdjacentHTML('beforeend', '<ytd-watch-flexy video-id="other"></ytd-watch-flexy>')
    const url = watch + '&t=17s'
    const result = screenshotSource(doc, url)
    expect(result.sourceUrl).toBe(url)
    expect(result.meta).not.toHaveProperty('timestamp')
    expect(result.meta).not.toHaveProperty('channel')
  })
})
