import { basename } from 'node:path'
import JSZip from 'jszip'

const MAX_ENTRY_BYTES = 100 * 1024 * 1024
const MAX_SEGMENT_CHARS = 12_000
const EXPORT_NAME = /^conversations(?:[-_]\d+)?\.json$/i
type Obj = Record<string, unknown>
const obj = (value: unknown): Obj | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : null
const str = (value: unknown) => typeof value === 'string' ? value.trim() : ''

export class ChatgptImportError extends Error {
  constructor(public readonly code: string, message: string, public readonly statusCode = 422) {
    super(message)
  }
}
export interface ChatSegment { stableKey: string; locator: string; text: string }
export interface ChatConversation { id: string; title: string; sourceUrl: string | null; updatedAt: string | null; segments: ChatSegment[] }

function textContent(value: unknown) {
  const content = obj(value)
  const parts = Array.isArray(content?.parts) ? content.parts : []
  return parts.map((part) => typeof part === 'string' ? part : str(obj(part)?.text)).filter(Boolean).join('\n').trim()
    || str(content?.text)
}

function currentPath(conversation: Obj) {
  const mapping = obj(conversation.mapping)
  if (!mapping) {
    const messages = Array.isArray(conversation.messages) ? conversation.messages : []
    return messages.flatMap((raw, index) => {
      const message = obj(raw)
      const role = str(obj(message?.author)?.role)
      const recipient = str(message?.recipient)
      const text = textContent(message?.content)
      return (role === 'user' || role === 'assistant') && (!recipient || recipient === 'all') && text
        ? [{ id: str(message?.id) || `message-${index}`, role, text }] : []
    })
  }
  let nodeId = str(conversation.current_node)
  if (!nodeId) {
    const leaves = Object.entries(mapping).filter(([, node]) => {
      const children = obj(node)?.children
      return !Array.isArray(children) || children.length === 0
    })
    leaves.sort((a, b) => Number(obj(obj(b[1])?.message)?.create_time || 0) - Number(obj(obj(a[1])?.message)?.create_time || 0))
    nodeId = leaves[0]?.[0] ?? ''
  }
  const path: Array<{ id: string; role: string; text: string }> = []
  const seen = new Set<string>()
  while (nodeId && !seen.has(nodeId)) {
    seen.add(nodeId)
    const node = obj(mapping[nodeId])
    if (!node) break
    const message = obj(node.message)
    const role = str(obj(message?.author)?.role)
    const recipient = str(message?.recipient)
    const text = textContent(message?.content)
    if ((role === 'user' || role === 'assistant') && (!recipient || recipient === 'all') && text) path.push({ id: nodeId, role, text })
    nodeId = str(node.parent)
  }
  return path.reverse()
}

function segment(path: ReturnType<typeof currentPath>): ChatSegment[] {
  const result: ChatSegment[] = []
  let lines: string[] = [], length = 0, firstKey = '', firstIndex = 0, lastIndex = 0
  function flush() {
    if (!lines.length) return
    result.push({ stableKey: `segment:${firstKey}`, locator: `消息 ${firstIndex}–${lastIndex}`, text: lines.join('\n\n') })
    lines = []; length = 0; firstKey = ''
  }
  path.forEach((message, index) => {
    const label = message.role === 'user' ? '我' : 'ChatGPT'
    for (let offset = 0; offset < message.text.length; offset += MAX_SEGMENT_CHARS - 100) {
      const part = `${label}：${message.text.slice(offset, offset + MAX_SEGMENT_CHARS - 100)}`
      if (lines.length && length + part.length + 2 > MAX_SEGMENT_CHARS) flush()
      if (!firstKey) { firstKey = `${message.id}:${offset}`; firstIndex = index + 1 }
      lastIndex = index + 1; lines.push(part); length += part.length + 2
    }
  })
  flush()
  return result
}

export function parseChatConversation(raw: unknown): ChatConversation | null {
  const value = obj(raw)
  if (!value) return null
  const id = str(value.id) || str(value.conversation_id)
  if (!id || id.length > 200) return null
  const path = currentPath(value)
  if (!path.length) return null
  const updated = value.update_time
  const updatedDate = typeof updated === 'number' ? new Date(updated * 1000)
    : typeof updated === 'string' ? new Date(updated) : null
  return { id, title: str(value.title).slice(0, 200) || '未命名对话',
    sourceUrl: /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(id) ? `https://chatgpt.com/c/${encodeURIComponent(id)}` : null,
    updatedAt: updatedDate && !Number.isNaN(updatedDate.getTime()) ? updatedDate.toISOString() : null,
    segments: segment(path) }
}

function readJson(bytes: Buffer): unknown[] {
  if (bytes.byteLength > MAX_ENTRY_BYTES) throw new ChatgptImportError('CHAT_EXPORT_TOO_LARGE', '聊天记录文件过大', 413)
  let parsed: unknown
  try { parsed = JSON.parse(bytes.toString('utf8')) }
  catch { throw new ChatgptImportError('INVALID_CHAT_EXPORT', '聊天记录 JSON 无法解析') }
  const list = Array.isArray(parsed) ? parsed : obj(parsed)?.conversations
  if (!Array.isArray(list)) throw new ChatgptImportError('INVALID_CHAT_EXPORT', '没有找到 ChatGPT 对话列表')
  return list
}

export async function parseChatgptExport(file: { name: string; bytes: Buffer }): Promise<ChatConversation[]> {
  const files: Buffer[] = []
  if (/\.zip$/i.test(file.name)) {
    let zip: JSZip
    try { zip = await JSZip.loadAsync(file.bytes) }
    catch { throw new ChatgptImportError('INVALID_CHAT_EXPORT', '导出 ZIP 无法打开') }
    const entries = Object.values(zip.files).filter((entry) => !entry.dir && EXPORT_NAME.test(basename(entry.name)))
    if (!entries.length) throw new ChatgptImportError('INVALID_CHAT_EXPORT', 'ZIP 中没有 conversations.json')
    for (const entry of entries) {
      const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0
      if (size > MAX_ENTRY_BYTES) throw new ChatgptImportError('CHAT_EXPORT_TOO_LARGE', '聊天记录文件过大', 413)
      files.push(await entry.async('nodebuffer'))
    }
  } else if (EXPORT_NAME.test(basename(file.name))) files.push(file.bytes)
  else throw new ChatgptImportError('INVALID_CHAT_EXPORT', '请选择 ChatGPT 导出的 ZIP 或 conversations.json')
  const conversations = new Map<string, ChatConversation>()
  for (const bytes of files) for (const raw of readJson(bytes)) {
    const value = parseChatConversation(raw)
    if (value) conversations.set(value.id, value)
  }
  return [...conversations.values()]
}
