// Add a bundled asset only after review. Keep pending candidates outside Metro's import graph.
export type Template = {
  name: string
  source: string
  licence: 'cleared'
  image: number
}

export const templates: readonly Template[] = []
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
