import { isIP } from 'node:net'

// Metadata only. No request is made here. A future image proxy must validate DNS and redirects.
export function sourceImage(raw: unknown, base?: string): string | null {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 4096) return null
  try {
    const url = new URL(raw.trim().replaceAll('&amp;', '&'), base)
    const host = url.hostname.replace(/\.$/, '')
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      isIP(host) || !host.includes('.') || host.startsWith('[') || /\.(local|localhost)$/.test(host)) return null
    url.hash = ''
    return url.href.length <= 4096 ? url.href : null
  } catch { return null }
}
