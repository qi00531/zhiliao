const feedTypes = new Set([
  'application/rss+xml',
  'application/atom+xml',
  'application/feed+json',
  'application/xml',
  'text/xml',
])

function attributes(tag: string) {
  const values = new Map<string, string>()
  const pattern = /([\w:-]+)\s*=\s*(["'])(.*?)\2/g
  for (const match of tag.matchAll(pattern)) values.set(match[1].toLowerCase(), match[3])
  return values
}

export function discoverFeedUrl(html: string, pageUrl: string) {
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = attributes(match[0])
    const relations = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/)
    const type = (attrs.get('type') ?? '').toLowerCase().split(';', 1)[0]
    const href = attrs.get('href')
    if (!relations.includes('alternate') || !feedTypes.has(type) || !href) continue
    try {
      const resolved = new URL(href, pageUrl)
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') return resolved.toString()
    } catch {
      continue
    }
  }
  return null
}
