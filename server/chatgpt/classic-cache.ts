import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import { parseChatConversation, type ChatConversation } from './parse-export'

const HEADER_BYTES = 8192
const ENTRY_BYTES = 256
const MAX_BODY_BYTES = 8 * 1024 * 1024
type CacheRecord = { key: string; created: bigint; body: unknown }

function decodeJson(bytes: Buffer): unknown {
  for (const decode of [(value: Buffer) => value, brotliDecompressSync, gunzipSync, inflateSync]) {
    try { return JSON.parse(decode(bytes).toString('utf8')) }
    catch { /* Try the next encoding. */ }
  }
  return null
}

export async function readClassicCache(cacheDataDirectory: string): Promise<{
  conversations: ChatConversation[]; activeCount: number; archivedCount: number; cachedDetailCount: number
}> {
  const blocks = await Promise.all([0, 1, 2, 3].map((number) => readFile(join(cacheDataDirectory, `data_${number}`))))
  const data = blocks[1]
  async function stream(address: number, size: number): Promise<Buffer> {
    if (!address || size <= 0 || size > MAX_BODY_BYTES) return Buffer.alloc(0)
    const type = address >>> 28 & 7
    if (type === 0) {
      try { return (await readFile(join(cacheDataDirectory, `f_${(address & 0x0fffffff).toString(16).padStart(6, '0')}`))).subarray(0, size) }
      catch { return Buffer.alloc(0) }
    }
    const blockSize = ({ 2: 256, 3: 1024, 4: 4096 } as Record<number, number>)[type]
    if (!blockSize) return Buffer.alloc(0)
    const file = blocks[address >>> 16 & 255]
    const offset = HEADER_BYTES + (address & 65535) * blockSize
    return file?.subarray(offset, offset + size) ?? Buffer.alloc(0)
  }

  const records: CacheRecord[] = []
  for (let offset = HEADER_BYTES; offset + ENTRY_BYTES <= data.length; offset += ENTRY_BYTES) {
    const keyLength = data.readInt32LE(offset + 32)
    if (keyLength < 1 || keyLength > 160) continue
    const key = data.subarray(offset + 96, offset + 96 + keyLength).toString('utf8')
    if (!key.includes('https://chatgpt.com/backend-api/conversation')) continue
    const bodySize = data.readInt32LE(offset + 44)
    const body = await stream(data.readUInt32LE(offset + 60), bodySize)
    if (body.length !== bodySize) continue
    const decoded = decodeJson(body)
    if (!decoded) continue
    records.push({ key, created: data.readBigUInt64LE(offset + 24), body: decoded })
  }

  const lists = records.filter((record) => /\/backend-api\/conversations\?/.test(record.key))
  const allowed = new Map<string, string | null>()
  let activeCount = 0
  const archivedCount = 0
  for (const archived of [false]) {
    const matching = lists.filter((record) => record.key.includes(`is_archived=${archived}`) && (record.body as { offset?: number }).offset === 0)
      .sort((a, b) => a.created > b.created ? -1 : a.created < b.created ? 1 : 0)
    const latest = matching[0]?.body as { items?: Array<{ id?: string; conversation_id?: string; update_time?: string }>; total?: number } | undefined
    if (!latest || !Array.isArray(latest.items) || latest.items.length !== latest.total) continue
    for (const item of latest.items) {
      const id = item.id || item.conversation_id
      if (id) allowed.set(id, item.update_time ?? null)
    }
    activeCount = latest.items.length
  }
  const details = new Map<string, CacheRecord>()
  for (const record of records) {
    const body = record.body as { conversation_id?: string; mapping?: unknown }
    if (!body?.conversation_id || (!body.mapping && !Array.isArray((body as { messages?: unknown }).messages))) continue
    const previous = details.get(body.conversation_id)
    if (!previous || record.created > previous.created) details.set(body.conversation_id, record)
  }
  const conversations: ChatConversation[] = []
  for (const [id, updatedAt] of allowed) {
    const raw = details.get(id)?.body
    const parsed = raw ? parseChatConversation(raw) : null
    if (parsed) conversations.push({ ...parsed, updatedAt: updatedAt ?? parsed.updatedAt })
  }
  return { conversations, activeCount, archivedCount, cachedDetailCount: details.size }
}
