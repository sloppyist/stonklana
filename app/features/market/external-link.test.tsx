import { fireEvent, render, screen } from '@testing-library/react-native'
import { Text } from 'react-native'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExternalLink, linkTarget } from './external-link'

const openBrowserAsync = vi.hoisted(() => vi.fn(async () => ({ type: 'opened' })))
vi.mock('expo-web-browser', () => ({ openBrowserAsync }))

const url = 'https://www.coingecko.com/en/coins/nvidia-xstock'

beforeEach(() => openBrowserAsync.mockClear())

describe('linkTarget', () => {
  it('accepts http(s) URLs and rejects absent, malformed and non-web ones', () => {
    expect(linkTarget(url)).toBe(url)
    expect(linkTarget(null)).toBeNull()
    expect(linkTarget('')).toBeNull()
    expect(linkTarget('not a url')).toBeNull()
    expect(linkTarget('javascript:alert(1)')).toBeNull()
  })
})

describe('ExternalLink', () => {
  it('is a pressable link that opens the verified URL in the in-app browser on native', async () => {
    await render(
      <ExternalLink url={url} label="View on CoinGecko">
        <Text>Row</Text>
      </ExternalLink>,
    )
    await fireEvent.press(screen.getByLabelText('View on CoinGecko'))
    await vi.waitFor(() => expect(openBrowserAsync).toHaveBeenCalledWith(url))
  })

  it('is not pressable and has no link semantics without a verified URL', async () => {
    await render(
      <ExternalLink url={null} label="View on CoinGecko">
        <Text>Row</Text>
      </ExternalLink>,
    )
    expect(screen.getByText('Row')).toBeTruthy()
    expect(screen.queryByLabelText('View on CoinGecko')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(openBrowserAsync).not.toHaveBeenCalled()
  })

  it('treats an unsafe URL as absent', async () => {
    await render(
      <ExternalLink url="javascript:alert(1)" label="View on CoinGecko">
        <Text>Row</Text>
      </ExternalLink>,
    )
    expect(screen.queryByRole('link')).toBeNull()
  })
})
