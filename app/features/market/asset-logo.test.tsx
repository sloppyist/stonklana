import { act, render, screen } from '@testing-library/react-native'
import { describe, expect, it } from 'vitest'
import { assetMark } from './asset-identity'
import { AssetLogo } from './asset-logo'

const asset = { slug: 'tesla', name: 'Tesla', logoUrl: 'https://coin-images.coingecko.com/x.png' }

describe('AssetLogo', () => {
  it('shows the letter mark when there is no logo URL', async () => {
    await render(<AssetLogo asset={{ ...asset, logoUrl: null }} />)
    expect(screen.getByText('T')).toBeTruthy()
    expect(screen.queryByTestId('asset-logo-image')).toBeNull()
  })

  it('renders the remote image instead of the mark when a URL is present', async () => {
    await render(<AssetLogo asset={asset} />)
    expect(screen.getByTestId('asset-logo-image').props.source).toEqual([{ uri: asset.logoUrl }])
    expect(screen.queryByText('T')).toBeNull()
  })

  it('falls back to the letter mark when the image fails to load', async () => {
    await render(<AssetLogo asset={asset} />)
    await act(async () => screen.getByTestId('asset-logo-image').props.onError())
    expect(screen.queryByTestId('asset-logo-image')).toBeNull()
    expect(screen.getByText('T')).toBeTruthy()
  })
})

describe('assetMark', () => {
  it('derives colours from the slug alone, not the name', () => {
    const a = assetMark({ slug: 'tesla', name: 'Tesla' })
    expect(assetMark({ slug: 'tesla', name: 'Renamed' })).toMatchObject({ color: a.color, ink: a.ink })
  })

  it('pins a slug to a colour so a change to the hash is noticed', () => {
    // 'a' hashes to 97; 97 % 8 === 1.
    expect(assetMark({ slug: 'a', name: 'A' })).toMatchObject({ color: '#F0D6CF', ink: '#B54032' })
  })
})
