import { Alert, Platform } from 'react-native'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { notify } from './watchlist'

const original = Platform.OS

function setPlatform(os: string) {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true })
}

describe('watchlist notices', () => {
  afterEach(() => {
    setPlatform(original)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows a browser alert on web, where Alert.alert does nothing', () => {
    const browserAlert = vi.fn()
    vi.stubGlobal('alert', browserAlert)
    const native = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    setPlatform('web')
    notify('Your watchlist can hold up to 50 stars.')
    expect(browserAlert).toHaveBeenCalledWith('Your watchlist can hold up to 50 stars.')
    expect(native).not.toHaveBeenCalled()
  })

  it('uses the native alert on Android', () => {
    const browserAlert = vi.fn()
    vi.stubGlobal('alert', browserAlert)
    const native = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    setPlatform('android')
    notify('Could not save your watchlist. Please try again.')
    expect(native).toHaveBeenCalledWith('Could not save your watchlist. Please try again.')
    expect(browserAlert).not.toHaveBeenCalled()
  })
})
