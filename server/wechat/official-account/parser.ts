import { zstdDecompressSync } from 'node:zlib'
import { sourceImage } from '../../information/image'
import { XMLParser } from 'fast-xml-parser'
import { normalizeOfficialArticleUrl } from './url'
import type { OfficialAccountArticle, OfficialAccountNotification } from './types'

const MAX_COMPRESSED_BYTES = 4 * 1024 * 1024
const MAX_DECOMPRESSED_BYTES = 4 * 1024 * 1024
const MAX_ITEMS = 20

function payloadBytes(value: unknown) {
  if (value instanceof Uint8Array) {
    if (value.byteLength > MAX_COMPRESSED_BYTES) throw new Error('invalid_official_account_payload')
    return value
  }
  if (typeof value !== 'string' || !/^\d+(,\d+)+$/.test(value)) throw new Error('invalid_official_account_payload')
  const values = value.split(',').map(Number)
  if (values.length > MAX_COMPRESSED_BYTES || values.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
    throw new Error('invalid_official_account_payload')
  }
  return Buffer.from(values)
}

function requiredText(value: unknown, code: string, maxLength: number) {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  if (!text || text.length > maxLength) throw new Error(code)
  return text
}

function articleItems(parsed: unknown): unknown[] {
  const root = parsed as { msg?: { appmsg?: { mmreader?: { category?: { item?: unknown } } } } }
  const value = root.msg?.appmsg?.mmreader?.category?.item
  const items = Array.isArray(value) ? value : value ? [value] : []
  if (items.length === 0 || items.length > MAX_ITEMS) throw new Error('invalid_official_article_items')
  return items
}

export function decodeOfficialAccountPayload(input: {
  accountId: string
  notificationId: string
  receivedAtSeconds: number
  sourceTable: string
  sourceLocalId: number
  messageContent: unknown
}): OfficialAccountNotification {
  const compressed = payloadBytes(input.messageContent)
  let xml: string
  try {
    const decoded = zstdDecompressSync(compressed, { maxOutputLength: MAX_DECOMPRESSED_BYTES })
    xml = decoded.toString('utf8')
  } catch {
    throw new Error('invalid_official_account_zstd')
  }
  if (Buffer.byteLength(xml) > MAX_DECOMPRESSED_BYTES || xml.includes('\uFFFD')) throw new Error('invalid_official_account_xml')
  let parsed: unknown
  try {
    parsed = new XMLParser({ ignoreAttributes: true, trimValues: true, parseTagValue: false }).parse(xml)
  } catch {
    throw new Error('invalid_official_account_xml')
  }
  const receivedAt = new Date(input.receivedAtSeconds * 1000)
  if (!Number.isFinite(receivedAt.getTime())) throw new Error('invalid_official_received_time')
  const articles: OfficialAccountArticle[] = articleItems(parsed).map((raw, index) => {
    const item = raw as Record<string, unknown>
    const title = requiredText(item.title, 'invalid_official_article_title', 500)
    const publishedSeconds = Number(requiredText(item.pub_time, 'invalid_official_article_time', 20))
    if (!Number.isInteger(publishedSeconds) || publishedSeconds <= 0) throw new Error('invalid_official_article_time')
    const normalized = normalizeOfficialArticleUrl(requiredText(item.url, 'invalid_official_article_url', 4_096))
    return {
      articleId: normalized.articleId,
      accountId: input.accountId,
      notificationId: input.notificationId,
      position: index + 1,
      title,
      description: typeof item.summary === 'string' ? item.summary.trim().slice(0, 1000) : '',
      imageUrl: [item.cover_16_9, item.cover, item.cover_235_1, item.cover_1_1]
        .map(value => sourceImage(value)).find(Boolean) ?? null,
      sourceUrl: normalized.url,
      publishedAt: new Date(publishedSeconds * 1000),
      receivedAt,
      sourceTable: input.sourceTable,
      sourceLocalId: input.sourceLocalId,
    }
  })
  return {
    accountId: input.accountId,
    notificationId: input.notificationId,
    receivedAt,
    sourceTable: input.sourceTable,
    sourceLocalId: input.sourceLocalId,
    articles,
  }
}
