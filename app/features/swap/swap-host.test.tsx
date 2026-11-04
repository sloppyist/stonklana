import { fireEvent, render, screen } from '@testing-library/react-native'
import { Text } from 'react-native'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./config', () => ({ swapConfig: { baseUrl: 'http://proxy', referralAccount: null, feeBps: 50 } }))
vi.mock('./swap-sheet', () => ({
  SwapSheet: ({ target }: { target: { symbol: string } }) => <Text>sheet for {target.symbol}</Text>,
}))

import { BuyButton, SwapHost } from './swap-host'

const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'

describe('Buy button and host', () => {
  it('opens the sheet only on press', async () => {
    await render(
      <SwapHost>
        <BuyButton target={{ mint: BONK, symbol: 'BONK', name: 'Bonk' }} />
      </SwapHost>,
    )
    expect(screen.queryByText('sheet for BONK')).toBeNull()
    await fireEvent.press(screen.getByLabelText('Buy Bonk'))
    expect(screen.getByText('sheet for BONK')).toBeTruthy()
  })
  it('renders nothing for an asset without a valid mint, or outside a host', async () => {
    await render(
      <SwapHost>
        <BuyButton target={{ mint: 'nope', symbol: 'X', name: 'X' }} />
        <BuyButton target={null} />
      </SwapHost>,
    )
    expect(screen.queryByRole('button')).toBeNull()
    await render(<BuyButton target={{ mint: BONK, symbol: 'BONK', name: 'Bonk' }} />)
    expect(screen.queryByLabelText('Buy Bonk')).toBeNull()
  })
})
