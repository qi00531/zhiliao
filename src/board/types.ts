export const sourceLabels = { bilibili: 'B 站动态', wechat: '微信公众号', rss: 'RSS' } as const
export type BoardSource = keyof typeof sourceLabels
export interface BoardEntry {
  id: string
  source: BoardSource
  sourceLabel: string
  title: string
  sourceUrl: string
  imageUrl: string | null
  publishedAt: string
  status: string
  summary: string | null
  tags: string[]
}
