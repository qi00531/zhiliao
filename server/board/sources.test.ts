// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseArticles, parseSpace } from './sources'
import { sourceImage } from '../information/image'

const item = {
  type: 'DYNAMIC_TYPE_AV',
  modules: {
    module_author: { mid: 123, name: '作者', pub_ts: '1797760826' },
    module_dynamic: { major: { archive: {
      title: '视频', desc: '简介', bvid: 'BV1abc123456', cover: 'http://i0.hdslb.com/bfs/1.jpg',
    } } },
  },
}

describe('board source records', () => {
  it('limits public dynamics to videos of the requested creator and preserves BV identity', () => {
    const response = { code: 0, data: { items: [item, { type: 'DYNAMIC_TYPE_WORD' }] } }
    expect(parseSpace(response, '123')).toEqual([{
      source: 'bilibili', sourceKey: '123', externalId: 'BV1abc123456', sourceLabel: '作者',
      title: '视频', description: '简介', publishedAt: '2026-12-20T10:00:26.000Z',
      imageUrl: 'https://i0.hdslb.com/bfs/1.jpg', sourceUrl: 'https://www.bilibili.com/video/BV1abc123456/',
    }])
    expect(parseSpace(response, '456')).toEqual([])
    expect(() => parseSpace({ code: -352 }, '123')).toThrow('BILIBILI_RESPONSE_-352')
  })

  it('extracts the article image even when description is plain text and body includes an image', () => {
    const xml = `<rss xmlns:content="https://example.org/"><channel><title>周刊</title><item>
      <guid>entry</guid><link>https://example.org/article/1</link><title>标题</title>
      <pubDate>2026-12-20T10:00:26Z</pubDate><description>简介</description>
      <content:encoded><![CDATA[<img src="/cover.png">]]></content:encoded></item></channel></rss>`
    expect(parseArticles(xml, 'application/xml', 'https://example.org/feed')).toMatchObject([{
      source: 'rss', externalId: 'guid:entry', imageUrl: 'https://example.org/cover.png', description: '简介',
    }])
  })
  it.each(['javascript:alert(1)', 'data:image/png;base64,xx', 'https://user:pass@domain.com', 'http://127.0.0.1/a.jpg', 'http://localhost/image'])('rejects %s', url => {
    expect(sourceImage(url)).toBeNull()
  })
})
