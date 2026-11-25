// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { classifyFile, classifyTextInput } from './classify'

describe('intake classification', () => {
  it('recognizes and trims public-looking URLs', () => {
    expect(classifyTextInput(' https://example.com/news ')).toEqual({ kind: 'url', value: 'https://example.com/news' })
  })

  it('keeps non-URL input as text', () => {
    expect(classifyTextInput('会议结论：下周发布')).toEqual({ kind: 'text', value: '会议结论：下周发布' })
  })

  it('rejects empty input', () => {
    expect(() => classifyTextInput('   ')).toThrowError(expect.objectContaining({ code: 'EMPTY_INPUT' }))
  })

  it('classifies supported document and audio files', () => {
    expect(classifyFile({ name: 'brief.pdf', mimeType: 'application/pdf', size: 20 })).toEqual({ kind: 'file', fileKind: 'document' })
    expect(classifyFile({ name: 'brief.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 20 })).toEqual({ kind: 'file', fileKind: 'document' })
    expect(classifyFile({ name: 'note.md', mimeType: '', size: 20 })).toEqual({ kind: 'file', fileKind: 'document' })
    expect(classifyFile({ name: 'memo.m4a', mimeType: 'audio/mp4', size: 20 })).toEqual({ kind: 'file', fileKind: 'audio' })
  })

  it('rejects unsupported and oversized files', () => {
    expect(() => classifyFile({ name: 'run.exe', mimeType: 'application/octet-stream', size: 20 })).toThrowError(expect.objectContaining({ code: 'UNSUPPORTED_FILE' }))
    expect(() => classifyFile({ name: 'large.pdf', mimeType: 'application/pdf', size: 10 * 1024 * 1024 + 1 })).toThrowError(expect.objectContaining({ code: 'FILE_TOO_LARGE' }))
  })
})
