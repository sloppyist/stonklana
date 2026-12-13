import { fireEvent, render, screen } from '@testing-library/react-native'
import { Platform } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ShareActions } from './share-actions'

const { save, remove, copy, open, single, chooser, installed } = vi.hoisted(() => ({
  installed: vi.fn(),
  single: vi.fn(),
  chooser: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  copy: vi.fn(),
  open: vi.fn(),
}))

vi.mock('expo-media-library', () => ({ Asset: { create: save } }))
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}
    delete() {
      remove(this.uri)
    }
  },
}))
vi.mock('@react-native-clipboard/clipboard', () => ({ default: { setString: copy } }))
vi.mock('react-native-share', () => ({
  default: { shareSingle: single, open: chooser, isPackageInstalled: installed },
  Social: { Twitter: 'twitter' },
}))
vi.mock('expo-web-browser', () => ({ openBrowserAsync: open }))

const uri = 'file:///cache/generated.png'
const caption = 'What a week! #SOL & 5% + 🪙'

async function press(action: string, text = caption) {
  await render(<ShareActions capture={async () => uri} caption={text} />)
  await fireEvent.press(screen.getByRole('button', { name: action }))
}

// Most tests below cover the manual draft flow, which is the fallback when the native share fails.
beforeEach(() => {
  installed.mockResolvedValue({ isInstalled: true })
  single.mockRejectedValue(Error('No share target'))
  chooser.mockRejectedValue(Error('No share target'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

describe('ShareActions on Android', () => {
  it.each([
    ['Share to Reddit', single, { success: false, message: 'CANCELED' }],
    ['Share on X', single, { success: false, message: 'CANCELED' }],
  ] as const)(
    'respects cancellation of %s without saving, copying or opening a draft',
    async (action, share, result) => {
      share.mockResolvedValueOnce(result)
      await press(action)
      expect(screen.getByText('Sharing cancelled.')).toBeTruthy()
      expect(remove).toHaveBeenCalledWith(uri)
      expect(remove).toHaveBeenCalledTimes(1)
      expect(save).not.toHaveBeenCalled()
      expect(copy).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()
      expect(screen.queryByLabelText('Open composer')).toBeNull()
    },
  )

  it('uses the manual fallback when X is unavailable', async () => {
    installed.mockResolvedValueOnce({ isInstalled: false })
    await press('Share on X')
    expect(single).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledWith(uri)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('allows time for the recipient to read the PNG and reports a clipboard failure accurately', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    chooser.mockResolvedValueOnce({ success: true })
    copy.mockImplementationOnce(() => {
      throw Error('Clipboard unavailable')
    })
    await press('Share to Reddit')
    expect(screen.getByText(/Couldn’t copy/)).toBeTruthy()
    expect(remove).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(remove).toHaveBeenCalledWith(uri)
  })

  it('shares the image and caption straight to X, with the caption also on the clipboard', async () => {
    single.mockResolvedValueOnce({ success: true })
    await press('Share on X')
    expect(single).toHaveBeenCalledWith({
      url: uri,
      type: 'image/png',
      message: caption + ' via @stonklana',
      failOnCancel: false,
      social: 'twitter',
    })
    expect(copy).toHaveBeenCalledWith(caption + ' via @stonklana')
    expect(save).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(screen.getByText(/Opened X.*Caption copied/)).toBeTruthy()
  })

  it('opens Reddit directly with the image and caption', async () => {
    single.mockResolvedValueOnce({ success: true })
    await press('Share to Reddit')
    expect(single).toHaveBeenCalledWith(
      expect.objectContaining({ social: 'reddit', url: uri, type: 'image/png', message: caption }),
    )
    expect(chooser).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })

  it('falls back to the system chooser when the direct Reddit launch fails', async () => {
    chooser.mockResolvedValueOnce({ success: true })
    await press('Share to Reddit')
    expect(chooser).toHaveBeenCalledWith(expect.objectContaining({ url: uri, type: 'image/png', message: caption }))
    expect(open).not.toHaveBeenCalled()
  })

  it('uses the chooser when Reddit is not installed', async () => {
    installed.mockResolvedValue({ isInstalled: false })
    chooser.mockResolvedValueOnce({ success: true })
    await press('Share to Reddit')
    expect(single).not.toHaveBeenCalled()
    expect(chooser).toHaveBeenCalled()
  })

  it('falls back to the saved image and a prefilled draft when the share fails', async () => {
    await press('Share on X')
    expect(save).toHaveBeenCalledWith(uri)
    expect(open).toHaveBeenCalledWith(
      'https://x.com/intent/tweet?text=' + encodeURIComponent(caption + ' via @stonklana'),
    )
    expect(screen.getByText(/Attach the saved image before posting/)).toBeTruthy()
  })
})

describe('ShareActions manual draft flow', () => {
  it('saves only on request and removes the temporary copy', async () => {
    await press('Save image')
    expect(save).toHaveBeenCalledWith(uri)
    expect(remove).toHaveBeenCalledWith(uri)
    expect(copy).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(screen.getByText('Image saved to your gallery.')).toBeTruthy()
  })

  it.each([
    ['Share on X', 'https://x.com/intent/tweet?text=', caption + ' via @stonklana'],
    ['Share to Reddit', 'https://www.reddit.com/r/stonklana/submit?title=', caption],
  ])('saves, copies and opens an encoded draft for %s', async (action, prefix, text) => {
    await press(action)
    expect(save).toHaveBeenCalledBefore(copy)
    expect(copy).toHaveBeenCalledWith(text)
    expect(copy).toHaveBeenCalledBefore(open)
    expect(open).toHaveBeenCalledWith(prefix + encodeURIComponent(text))
    expect(screen.getByText(/Attach the saved image before posting/)).toBeTruthy()
  })

  it('keeps the X credit for an empty caption and lets members retry a failed link', async () => {
    open.mockRejectedValueOnce(Error('No browser'))
    await press('Share on X', '')
    expect(copy).toHaveBeenCalledWith('via @stonklana')
    expect(screen.getByLabelText('Open composer')).toBeTruthy()
  })

  it('stops before disclosure and cleans up on a failed save', async () => {
    save.mockRejectedValueOnce(Error('No space'))
    await press('Share to Reddit')
    expect(remove).toHaveBeenCalledWith(uri)
    expect(copy).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(screen.getByText(/Couldn’t save/)).toBeTruthy()
  })

  it('still opens the prefilled draft if the clipboard fails', async () => {
    copy.mockImplementationOnce(() => {
      throw Error('Denied')
    })
    await press('Share on X')
    expect(open).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/Couldn’t copy/)).toBeTruthy()
  })

  it('on web starts a download and provides a direct composer link when popups are blocked', async () => {
    const platform = Platform.OS
    const link = { click: vi.fn(), href: '', download: '' }
    vi.stubGlobal('document', { createElement: () => link })
    vi.stubGlobal('navigator', { clipboard: { writeText: copy } })
    vi.stubGlobal('window', { open: () => null })
    try {
      Object.assign(Platform, { OS: 'web' })
      await press('Post on X')
      expect(link.click).toHaveBeenCalled()
      expect(link.download).toBe('stonklana.png')
      expect(copy).toHaveBeenCalledWith(caption + ' via @stonklana')
      expect(screen.getByLabelText('Open composer').props.href).toBe(
        'https://x.com/intent/tweet?text=' + encodeURIComponent(caption + ' via @stonklana'),
      )
      expect(save).not.toHaveBeenCalled()
    } finally {
      Object.assign(Platform, { OS: platform })
    }
  })
})
