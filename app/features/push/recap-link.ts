const SLUG = /^[a-z0-9][a-z0-9-]*$/

function slugFromUrl(url: string): string | null {
  const match = /^stonklana:\/\/stonks\/([^/?#]+)/.exec(url) ?? /^\/stonks\/([^/?#]+)/.exec(url)
  if (!match) return null
  try {
    return decodeURIComponent(match[1] ?? '')
  } catch {
    return null
  }
}

export function stonkSlugFromNotificationData(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const record = data as { slug?: unknown; url?: unknown }
  const candidate =
    typeof record.slug === 'string' ? record.slug : typeof record.url === 'string' ? slugFromUrl(record.url) : null
  return candidate !== null && SLUG.test(candidate) ? candidate : null
}
