import { render, screen } from '@testing-library/react-native'
import { describe, expect, it } from 'vitest'
import { MemeCard } from './meme-card'
import { customStat } from './stats'
import { templates } from './templates'

describe('illustrated share cards', () => {
  it.each(templates)('renders $name with a dated comparison and separate punchline', async (template) => {
    await render(
      <MemeCard
        ref={null}
        template={template}
        asset="NVDA"
        stat={customStat('NVDA', 'EMMA −40.0%  JENSEN −55.5%', 'USD price change · Dec 3–9, 2026 UTC')!}
        caption={'Are you investing in AI?\nTechnically.'}
      />,
    )
    for (const line of [
      'Are you investing in AI?',
      'Technically.',
      'EMMA −40.0%  JENSEN −55.5%',
      'USD price change · Dec 3–9, 2026 UTC',
      'Powered by CoinGecko + UGC · User-entered stat',
    ]) {
      expect(JSON.stringify(screen.toJSON())).toContain(JSON.stringify(line))
    }
  })
})
