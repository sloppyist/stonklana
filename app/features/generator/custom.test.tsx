import { fireEvent, render, screen } from '@testing-library/react-native'
import { describe, expect, it, vi } from 'vitest'
import { envelope, stonkDetailPayload } from '@/features/snapshot/fixtures'
import { Generator } from './generator'

vi.mock('@/features/snapshot/hooks', () => ({
  useStonks: () => ({}),
  useTokenizedStocks: () => ({}),
}))
vi.mock('./share-actions', () => ({ ShareActions: () => null }))
vi.mock('expo-web-browser', () => ({ openBrowserAsync: vi.fn() }))

describe('Custom stat', () => {
  it('works for any stock and keeps the user credit in both export layouts', async () => {
    const detail = envelope('test', stonkDetailPayload('spacex')!, {
      generatedAt: new Date().toISOString(),
      observedFrom: null,
    })
    await render(<Generator detail={detail} onClose={() => {}} />)
    expect(screen.queryByText(/EMMA|JENSEN|AI data search/i)).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: 'Custom' }))
    await fireEvent.changeText(screen.getByLabelText('Custom stat'), '   ')
    expect(JSON.stringify(screen.toJSON())).not.toContain(' + UGC')
    await fireEvent.changeText(screen.getByLabelText('Custom stat'), 'Tracked pairs 12')
    await fireEvent.changeText(screen.getByLabelText('Stat context'), 'July 2026')
    for (const name of ['Stonklana', 'Two Buttons']) {
      await fireEvent.press(screen.getByRole('button', { name }))
      const card = JSON.stringify(screen.toJSON())
      expect(card).toContain('Powered by CoinGecko + UGC · User-entered stat')
      expect(card).toContain('Tracked pairs 12')
      expect(card).toContain('July 2026')
    }
    await fireEvent.press(screen.getByRole('button', { name: 'No stat' }))
    expect(screen.queryByLabelText('Custom stat')).toBeNull()
    expect(JSON.stringify(screen.toJSON())).not.toContain('Tracked pairs 12')
  })
})
