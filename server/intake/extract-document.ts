import { extname } from 'node:path'
import mammoth from 'mammoth'
import { PDFParse } from 'pdf-parse'
import { IntakeError } from './types'

const MAX_TEXT_LENGTH = 100_000

export async function extractDocumentText(file: { name: string; mimeType: string; bytes: Buffer }) {
  const extension = extname(file.name).toLowerCase()
  if (extension === '.txt' || extension === '.md' || extension === '.markdown' || file.mimeType === 'text/plain' || file.mimeType === 'text/markdown') {
    return file.bytes.toString('utf8').slice(0, MAX_TEXT_LENGTH)
  }
  try {
    let text = ''
    if (extension === '.pdf' || file.mimeType === 'application/pdf') {
      const parser = new PDFParse({ data: new Uint8Array(file.bytes) })
      try { text = (await parser.getText()).text }
      finally { await parser.destroy() }
    } else if (extension === '.docx' || file.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      text = (await mammoth.extractRawText({ buffer: file.bytes })).value
    }
    if (!text.trim()) throw new IntakeError('DOCUMENT_HAS_NO_TEXT', '未提取到文字；扫描版文件暂不支持', 422)
    return text.trim().slice(0, MAX_TEXT_LENGTH)
  } catch (error) {
    if (error instanceof IntakeError) throw error
    throw new IntakeError('DOCUMENT_PARSE_FAILED', '文档解析失败，请检查文件是否损坏', 422)
  }
}
