const IDENTITY_KEYS = ['__biz', 'mid', 'idx'] as const
const OUTPUT_KEYS = ['__biz', 'mid', 'idx', 'sn', 'chksm'] as const

export function normalizeOfficialArticleUrl(raw: string): {
  articleId: string
  url: string
  checksum: string | null
} {
  let parsed: URL
  try {
    parsed = new URL(raw.replaceAll('&amp;', '&'))
  } catch {
    throw new Error('invalid_official_article_url')
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('invalid_official_article_protocol')
  if (parsed.hostname !== 'mp.weixin.qq.com') throw new Error('invalid_official_article_host')
  if (parsed.username || parsed.password) throw new Error('invalid_official_article_credentials')
  if (parsed.pathname !== '/s') throw new Error('invalid_official_article_path')

  const identity = IDENTITY_KEYS.map((key) => {
    const values = parsed.searchParams.getAll(key)
    if (values.length !== 1 || values[0].trim().length === 0) throw new Error('missing_official_article_identity')
    return values[0]
  })
  const canonical = new URL('https://mp.weixin.qq.com/s')
  for (const key of OUTPUT_KEYS) {
    const values = parsed.searchParams.getAll(key)
    if (values.length > 1) throw new Error('ambiguous_official_article_parameter')
    if (values[0]) canonical.searchParams.set(key, values[0])
  }
  return {
    articleId: identity.join(':'),
    url: canonical.toString(),
    checksum: parsed.searchParams.get('chksm'),
  }
}
