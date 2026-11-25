import { extname } from 'node:path'
import { IntakeError } from './types'

const MAX_FILE_BYTES = 10 * 1024 * 1024
const documentMimeTypes = new Set(['application/pdf', 'text/plain', 'text/markdown', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
const imageMimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp'])
const documentExtensions = new Set(['.pdf', '.docx', '.txt', '.md', '.markdown'])
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const audioExtensions = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.webm', '.aac', '.flac'])

export function classifyTextInput(input: string) {
  const value = input.trim()
  if (!value) throw new IntakeError('EMPTY_INPUT', '请输入网址或文字', 400)
  if (!/^https?:\/\//i.test(value)) return { kind: 'text' as const, value }

  try {
    const url = new URL(value)
    if (!url.hostname) throw new Error('missing hostname')
  } catch {
    throw new IntakeError('INVALID_URL', '网址格式不正确', 400)
  }
  return { kind: 'url' as const, value }
}

export function classifyFile(file: { name: string; mimeType: string; size: number }) {
  if (file.size > MAX_FILE_BYTES) throw new IntakeError('FILE_TOO_LARGE', '文件不能超过 10 MB', 413)

  const mimeType = file.mimeType.toLowerCase().split(';', 1)[0]
  const extension = extname(file.name).toLowerCase()
  if (documentMimeTypes.has(mimeType) || documentExtensions.has(extension)) return { kind: 'file' as const, fileKind: 'document' as const }
  if (imageMimeTypes.has(mimeType) || imageExtensions.has(extension)) return { kind: 'file' as const, fileKind: 'image' as const }
  if (mimeType.startsWith('audio/') || audioExtensions.has(extension)) return { kind: 'file' as const, fileKind: 'audio' as const }

  throw new IntakeError('UNSUPPORTED_FILE', '暂不支持这种文件', 422)
}
