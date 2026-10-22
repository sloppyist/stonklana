import { render } from '@testing-library/react-native'
import { processColor } from 'react-native'
import { describe, expect, it } from 'vitest'
import { colors } from '@/constants/theme'
import { Change, Sparkline } from '@/features/market/ui'

/** Collects every `d` and `stroke` prop in a rendered tree. */
function collect(node: unknown, out: { d: string[]; stroke: unknown[] } = { d: [], stroke: [] }) {
  if (Array.isArray(node)) node.forEach((n) => collect(n, out))
  else if (node && typeof node === 'object') {
    const { props, children } = node as { props?: Record<string, unknown>; children?: unknown }
    if (typeof props?.d === 'string') out.d.push(props.d)
    if (props?.stroke !== undefined) out.stroke.push(props.stroke)
    collect(children, out)
  }
  return out
}

function textColor(style: unknown): unknown {
  return Array.isArray(style)
    ? textColor(style.find((s) => s?.color))
    : (style as { color?: unknown } | undefined)?.color
}

describe('Change', () => {
  it('renders an em dash in the dim colour for a missing value', async () => {
    const screen = await render(<Change value={null} />)
    expect(textColor(screen.getByText('—').props.style)).toBe(colors.dim)
  })

  it('still colours real values', async () => {
    const up = await render(<Change value={1.5} />)
    expect(textColor(up.getByText('+1.50%').props.style)).toBe(colors.green)
    const down = await render(<Change value={-1.5} />)
    expect(textColor(down.getByText('-1.50%').props.style)).toBe(colors.red)
  })
})

describe('Sparkline', () => {
  const paths = async (data: number[], positive?: boolean | null) => {
    const screen = await render(<Sparkline data={data} positive={positive} />)
    return collect(screen.toJSON())
  }

  it.each([[[]], [[5]]])('draws a flat dim rule for %j instead of an invalid path', async (data) => {
    const { d, stroke } = await paths(data)
    expect(d.join('')).not.toContain('NaN')
    expect(d).toEqual(['M0,32 L200,32'])
    expect(stroke).toEqual([{ type: 0, payload: processColor(colors.dim) }])
  })

  it('scales a sub-dollar series to its own range', async () => {
    const { d } = await paths([0.01, 0.015, 0.02])
    expect(d[0]).not.toContain('NaN')
    const ys = d[0]
      .slice(1)
      .split(' L')
      .map((p) => Number(p.split(',')[1]))
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(40)
  })

  it('renders a constant series as a finite flat line', async () => {
    const { d } = await paths([3, 3, 3])
    expect(d[0]).not.toContain('NaN')
    const ys = d[0]
      .slice(1)
      .split(' L')
      .map((p) => p.split(',')[1])
    expect(new Set(ys)).toEqual(new Set(['32']))
  })

  it('draws a dim line when the direction is unknown', async () => {
    const { stroke } = await paths([1, 2, 3], null)
    expect(stroke).toEqual([{ type: 0, payload: processColor(colors.dim) }])
  })
})
