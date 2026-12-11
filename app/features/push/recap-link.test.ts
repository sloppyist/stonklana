import { describe, expect, it } from 'vitest'
import { stonkSlugFromNotificationData } from './recap-link'

describe('stonkSlugFromNotificationData', () => {
  it('reads a validated slug from slug or deep-link url data', () => {
    expect(stonkSlugFromNotificationData({ slug: 'nvidia' })).toBe('nvidia')
    expect(stonkSlugFromNotificationData({ url: 'stonklana://stonks/nvidia' })).toBe('nvidia')
    expect(stonkSlugFromNotificationData({ url: '/stonks/spacex?from=push' })).toBe('spacex')
  })

  it('ignores malformed, hostile or unrelated payloads', () => {
    for (const data of [
      null,
      {},
      { slug: '../evil' },
      { slug: 'NVIDIA' },
      { url: 'https://evil.example/stonks/nvidia' },
      { url: 'stonklana://stocks/nvidia' },
      { url: 'stonklana://stonks/%2e%2e%2Fevil' },
    ]) {
      expect(stonkSlugFromNotificationData(data)).toBeNull()
    }
  })
})
