import { describe, expect, it } from 'vitest'
import { normalizeOfficialArticleUrl } from './url'

describe('normalizeOfficialArticleUrl', () => {
  it('validates the exact host and emits a stable HTTPS identity', () => {
    expect(normalizeOfficialArticleUrl('http://mp.weixin.qq.com/s?__biz=B&mid=10&idx=2&sn=S&scene=1&xtrack=2')).toEqual({
      articleId: 'B:10:2',
      url: 'https://mp.weixin.qq.com/s?__biz=B&mid=10&idx=2&sn=S',
      checksum: null,
    })
  })

  it('keeps checksum evidence and ignores parameter order', () => {
    expect(normalizeOfficialArticleUrl('https://mp.weixin.qq.com/s?idx=2&chksm=C&mid=10&__biz=B&sn=S#top')).toEqual({
      articleId: 'B:10:2',
      url: 'https://mp.weixin.qq.com/s?__biz=B&mid=10&idx=2&sn=S&chksm=C',
      checksum: 'C',
    })
  })

  it.each([
    'https://mp.weixin.qq.com.evil.test/s?__biz=B&mid=10&idx=1',
    'ftp://mp.weixin.qq.com/s?__biz=B&mid=10&idx=1',
    'https://user:pass@mp.weixin.qq.com/s?__biz=B&mid=10&idx=1',
    'https://mp.weixin.qq.com/other?__biz=B&mid=10&idx=1',
  ])('rejects an unsafe source URL: %s', (url) => {
    expect(() => normalizeOfficialArticleUrl(url)).toThrow()
  })

  it.each([
    'https://mp.weixin.qq.com/s?mid=10&idx=1',
    'https://mp.weixin.qq.com/s?__biz=B&idx=1',
    'https://mp.weixin.qq.com/s?__biz=B&mid=10',
    'https://mp.weixin.qq.com/s?__biz=B&__biz=C&mid=10&idx=1',
  ])('rejects missing or ambiguous identity: %s', (url) => {
    expect(() => normalizeOfficialArticleUrl(url)).toThrow('missing_official_article_identity')
  })
})
