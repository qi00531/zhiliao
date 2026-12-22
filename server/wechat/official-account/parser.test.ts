import { zstdCompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { decodeOfficialAccountPayload } from './parser'

function payload(xml: string) {
  return [...zstdCompressSync(Buffer.from(xml))].join(',')
}

function input(xml: string) {
  return {
    accountId: 'account-id',
    notificationId: 'server:9001',
    receivedAtSeconds: 1_765_000_100,
    sourceTable: 'Msg_0123456789abcdef0123456789abcdef',
    sourceLocalId: 7,
    messageContent: payload(xml),
  }
}

const twoArticles = `<msg><appmsg><mmreader><category>
  <item><title><![CDATA[第一篇]]></title><url><![CDATA[http://mp.weixin.qq.com/s?__biz=B&mid=10&idx=1&sn=S1&scene=1]]></url><pub_time>1765000000</pub_time></item>
  <item><title><![CDATA[第二篇]]></title><url><![CDATA[https://mp.weixin.qq.com/s?__biz=B&mid=10&idx=2&sn=S2]]></url><pub_time>1765000010</pub_time></item>
</category></mmreader></appmsg></msg>`

describe('decodeOfficialAccountPayload', () => {
  it('expands every article in source order without retaining raw payload fields', () => {
    const result = decodeOfficialAccountPayload(input(twoArticles))
    expect(result).toMatchObject({
      accountId: 'account-id', notificationId: 'server:9001', sourceLocalId: 7,
      articles: [
        { articleId: 'B:10:1', position: 1, title: '第一篇', sourceUrl: 'https://mp.weixin.qq.com/s?__biz=B&mid=10&idx=1&sn=S1' },
        { articleId: 'B:10:2', position: 2, title: '第二篇', sourceUrl: 'https://mp.weixin.qq.com/s?__biz=B&mid=10&idx=2&sn=S2' },
      ],
    })
    expect(JSON.stringify(result)).not.toContain('<msg>')
    expect(JSON.stringify(result)).not.toContain('cover')
  })

  it('reads SQLite BLOBs without converting compressed bytes to text', () => {
    const messageContent = new Uint8Array(zstdCompressSync(Buffer.from(twoArticles)))
    expect(decodeOfficialAccountPayload({ ...input(twoArticles), messageContent }))
      .toEqual(decodeOfficialAccountPayload(input(twoArticles)))
  })

  it.each(['not-csv', '40,181,999', '1,2,3'])('rejects malformed payload %s', (messageContent) => {
    expect(() => decodeOfficialAccountPayload({ ...input(twoArticles), messageContent })).toThrow()
  })

  it('rejects the complete notification when one child is unsafe', () => {
    const xml = twoArticles.replace('https://mp.weixin.qq.com/s?__biz=B&mid=10&idx=2&sn=S2', 'https://evil.test/s?__biz=B&mid=10&idx=2')
    expect(() => decodeOfficialAccountPayload(input(xml))).toThrow()
  })

  it('rejects missing titles and invalid publication times', () => {
    expect(() => decodeOfficialAccountPayload(input(twoArticles.replace('<![CDATA[第一篇]]>', '')))).toThrow()
    expect(() => decodeOfficialAccountPayload(input(twoArticles.replace('1765000000', 'not-time')))).toThrow()
  })
})

it('maps the official article teaser and image without retaining raw XML', () => {
  const xml = twoArticles.replace('<item>', '<item><summary>导语</summary><cover>https://mmbiz.qpic.cn/1</cover>')
  const result = decodeOfficialAccountPayload(input(xml))
  expect(result.articles[0]).toMatchObject({ imageUrl: 'https://mmbiz.qpic.cn/1', description: '导语' })
  expect(result.articles[1].imageUrl).toBeNull()
})
