import { createHash } from 'node:crypto'
import { classifyFile, classifyTextInput } from './classify'
import { discoverFeedUrl } from './discover-feed'
import type { SnapshotInput } from '../information/repository'
import type { IntakeResult } from './types'
import { parseFeed } from '../rss/parse-feed'
import { sha256 } from '../rss/fingerprint'

type InitialMode = 'latest-20' | 'from-now'
type SaveResult = { sourceId: string; documentId: string; snapshotId: string; created: boolean }

interface Dependencies {
  repository: { saveSnapshot(input: SnapshotInput): Promise<SaveResult> }
  fetchWeb(url: string): Promise<{ url: string; body: string; contentType: string }>
  connectFeed(url: string, mode: InitialMode): Promise<{ id: string; title?: string }>
}

function cleanHtml(html: string) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100_000)
}

function pageTitle(html: string, url: string) {
  const match = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)
  return cleanHtml(match?.[1] ?? '') || new URL(url).hostname
}

function fileHash(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex')
}

export function createIntakeService(deps: Dependencies) {
  async function save(input: SnapshotInput, result: Omit<IntakeResult, 'id' | 'sourceId'>) {
    const stored = await deps.repository.saveSnapshot(input)
    return {
      ...result, id: stored.snapshotId, sourceId: stored.sourceId,
      analysisStatus: input.contentText.trim() ? 'pending' as const : 'waiting_for_parser' as const,
    }
  }

  async function intakeText(raw: string, initialMode: InitialMode): Promise<IntakeResult> {
    const input = classifyTextInput(raw)
    if (input.kind === 'text') {
      const hash = sha256(input.value)
      return save({
        kind: 'text', canonicalKey: `sha256:${hash}`, stableKey: 'body', title: input.value.slice(0, 40),
        mimeType: 'text/plain', contentText: input.value, contentBytes: null, contentSha256: hash,
        sourceUrl: null, locator: '全文', excerpt: input.value.slice(0, 1_000),
      }, { kind: 'text', status: 'saved', title: input.value.slice(0, 40), message: '已保存文字' })
    }

    const resource = await deps.fetchWeb(input.value)
    let isFeed = false
    try {
      parseFeed(resource.body, resource.contentType, resource.url)
      isFeed = true
    } catch {
      // A successful public fetch can still be an ordinary webpage.
    }
    if (isFeed) {
      const source = await deps.connectFeed(input.value, initialMode)
      return { id: source.id, sourceId: source.id, kind: 'feed', status: 'connected', title: source.title ?? new URL(input.value).hostname, message: '已接入 RSS' }
    }

    const discovered = discoverFeedUrl(resource.body, resource.url)
    if (discovered) {
      const source = await deps.connectFeed(discovered, initialMode)
      return { id: source.id, sourceId: source.id, kind: 'feed', status: 'connected', title: source.title ?? new URL(discovered).hostname, message: '已接入 RSS' }
    }

    const contentText = cleanHtml(resource.body)
    const title = pageTitle(resource.body, resource.url)
    const hash = sha256(contentText)
    return save({
      kind: 'webpage', canonicalKey: resource.url, stableKey: 'page', title,
      mimeType: resource.contentType || 'text/html', contentText, contentBytes: null, contentSha256: hash,
      sourceUrl: resource.url, locator: '网页正文', excerpt: contentText.slice(0, 1_000),
    }, { kind: 'webpage', status: 'saved', title, message: '已保存网页快照' })
  }

  async function intakeFile(file: { name: string; mimeType: string; bytes: Buffer }): Promise<IntakeResult> {
    classifyFile({ name: file.name, mimeType: file.mimeType, size: file.bytes.byteLength })
    const hash = fileHash(file.bytes)
    const mimeType = file.mimeType || 'application/octet-stream'
    const contentText = mimeType === 'text/plain' || mimeType === 'text/markdown' ? file.bytes.toString('utf8').slice(0, 100_000) : ''
    return save({
      kind: 'file', canonicalKey: `sha256:${hash}`, stableKey: 'file', title: file.name,
      mimeType, contentText, contentBytes: file.bytes, contentSha256: hash,
      sourceUrl: null, locator: '完整文件', excerpt: contentText.slice(0, 1_000),
    }, { kind: 'file', status: 'saved', title: file.name, message: '已保存文件' })
  }

  return { intakeText, intakeFile }
}
