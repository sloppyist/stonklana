import { fireEvent, render, screen } from '@testing-library/react-native'
import { Platform } from 'react-native'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ShareActions } from './share-actions'

const { save, remove, copy, open } = vi.hoisted(() => ({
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
vi.mock('expo-web-browser', () => ({ openBrowserAsync: open }))

const uri = 'file:///cache/generated.png'
const caption = 'What a week! #SOL & 5% + 🪙'

async function press(action: string, text = caption) {
  await render(<ShareActions capture={async () => uri} caption={text} />)
  await fireEvent.press(screen.getByRole('button', { name: action }))
}

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

describe('ShareActions', () => {
  it('saves only on request and removes the temporary copy', async () => {
    await press('Save image')
    expect(save).toHaveBeenCalledWith(uri)
    expect(remove).toHaveBeenCalledWith(uri)
    expect(copy).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(screen.getByText('Image saved to your gallery.')).toBeTruthy()
  })

  it.each([
    ['Post on X', 'https://x.com/intent/tweet?text=', caption + ' via @stonklana'],
    ['Post to r/stonklana', 'https://www.reddit.com/r/stonklana/submit?title=', caption],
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
    await press('Post on X', '')
    expect(copy).toHaveBeenCalledWith('via @stonklana')
    expect(screen.getByLabelText('Open composer')).toBeTruthy()
  })

  it('stops before disclosure and cleans up on a failed save', async () => {
    save.mockRejectedValueOnce(Error('No space'))
    await press('Post to r/stonklana')
    expect(remove).toHaveBeenCalledWith(uri)
    expect(copy).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(screen.getByText(/Couldn’t save/)).toBeTruthy()
  })

  it('still opens the prefilled draft if the clipboard fails', async () => {
    copy.mockImplementationOnce(() => {
      throw Error('Denied')
    })
    await press('Post on X')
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
