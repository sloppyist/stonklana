import { describe, expect, it } from 'vitest'
import { FEE_BPS_DEFAULT, resolveSwapConfig } from './config'

const REF = 'GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1'

describe('resolveSwapConfig', () => {
  it('requests no fee when no referral account is set, and defaults to the snapshot proxy', () => {
    expect(resolveSwapConfig({ snapshotBaseUrl: 'http://localhost:8787/' })).toEqual({
      feeMode: 'match',
      baseUrl: 'http://localhost:8787',
      referralAccount: null,
      feeBps: FEE_BPS_DEFAULT,
    })
  })
  it('ignores a malformed referral account instead of sending it', () => {
    expect(resolveSwapConfig({ referralAccount: 'not-an-address!' }).referralAccount).toBeNull()
    expect(resolveSwapConfig({ referralAccount: ` ${REF} ` }).referralAccount).toBe(REF)
  })
  it('clamps the fee to Jupiter’s 50 bps floor and the app’s 100 bps cap, and survives garbage', () => {
    expect(resolveSwapConfig({ feeBps: '10' }).feeBps).toBe(50)
    expect(resolveSwapConfig({ feeBps: '75' }).feeBps).toBe(75)
    expect(resolveSwapConfig({ feeBps: '255' }).feeBps).toBe(100)
    expect(resolveSwapConfig({ feeBps: 'abc' }).feeBps).toBe(50)
  })
  it('defaults to fee mode match and accepts match|referral|none (any case), ignoring anything else', () => {
    expect(resolveSwapConfig({}).feeMode).toBe('match')
    expect(resolveSwapConfig({ feeMode: ' Referral ' }).feeMode).toBe('referral')
    expect(resolveSwapConfig({ feeMode: 'none' }).feeMode).toBe('none')
    expect(resolveSwapConfig({ feeMode: 'free' }).feeMode).toBe('match')
  })
  it('rejects a separate swap origin in a production export', () => {
    expect(() =>
      resolveSwapConfig({ snapshotBaseUrl: 'https://api.stonklana.com', swapBaseUrl: 'https://wrong.invalid' }),
    ).toThrow(/origin/)
  })
  it('lets EXPO_PUBLIC_SWAP_BASE_URL override the snapshot origin; neither means swaps are off', () => {
    expect(resolveSwapConfig({ swapBaseUrl: 'https://swap.example', snapshotBaseUrl: 'http://x' }).baseUrl).toBe(
      'https://swap.example',
    )
    expect(resolveSwapConfig({}).baseUrl).toBeNull()
  })
})
