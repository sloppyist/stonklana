import { describe, expect, it, vi } from 'vitest'
import { PushRegistrationError, subscribePushToken, unsubscribePushToken } from './push-api'

const TOKEN = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]'

describe('push registration API', () => {
  it('posts only the token to subscribe and unsubscribe under the configured base URL', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      return new Response('{"ok":true}', { status: 200 })
    }) as unknown as typeof fetch
    await subscribePushToken('https://api.example.test/', TOKEN, fetchImpl)
    await unsubscribePushToken('https://api.example.test', TOKEN, fetchImpl)
    expect(calls.map((call) => call.url)).toEqual([
      'https://api.example.test/v1/push/subscribe',
      'https://api.example.test/v1/push/unsubscribe',
    ])
    for (const call of calls) expect(JSON.parse(String(call.init?.body))).toEqual({ token: TOKEN })
  })

  it('rejects network and non-200 failures without exposing the token in the error', async () => {
    const offline = vi.fn(async () => {
      throw new TypeError('offline')
    }) as unknown as typeof fetch
    await expect(subscribePushToken('https://api.example.test', TOKEN, offline)).rejects.toMatchObject({
      name: 'PushRegistrationError',
    })
    const forbidden = vi.fn(async () => new Response('{"error":"no"}', { status: 403 })) as unknown as typeof fetch
    const result = unsubscribePushToken('https://api.example.test', TOKEN, forbidden)
    await expect(result).rejects.toBeInstanceOf(PushRegistrationError)
    await expect(result).rejects.toMatchObject({ status: 403 })
    await expect(result).rejects.not.toMatchObject({ message: expect.stringContaining(TOKEN) })
  })
})
