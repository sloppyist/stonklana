// Vector art drawn in scenes.tsx. No downloaded meme images in the bundle.
export const templates = [
  { name: 'Are Ya Winning, Son?', source: 'site/index.html · inline illustration' },
  { name: 'Stonks', source: 'Original vector · scenes.tsx' },
  { name: 'Two Buttons', source: 'Original vector · scenes.tsx' },
  { name: 'Expanding Brain', source: 'Original vector · scenes.tsx' },
] as const
export type Template = (typeof templates)[number]
export const captionLimit = 84

/** Up to four lines. Break near a word boundary only if the rest still fits. */
export function captionLines(caption: string) {
  const chars = Array.from(caption.trim().replace(/\s+/g, ' ')).slice(0, captionLimit)
  const lines: string[] = []
  while (chars.length) {
    let length = Math.min(24, chars.length)
    if (chars.length > length) {
      const space = chars.lastIndexOf(' ', length)
      if (space > 12 && chars.length - space <= (3 - lines.length) * 24) length = space
    }
    lines.push(chars.splice(0, length).join('').trim())
    if (chars[0] === ' ') chars.shift()
  }
  return lines
}

export function valueSize(value: string, withImage: boolean) {
  const width = withImage ? 530 : 1060
  return Math.min(withImage ? 145 : 208, Math.floor(width / (0.65 * value.length)))
}
