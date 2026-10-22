// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { discoverFeedUrl } from './discover-feed'

describe('discoverFeedUrl', () => {
  it('resolves a declared RSS feed against the page URL', () => {
    expect(discoverFeedUrl(
      '<html><head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head></html>',
      'https://example.com/news',
    )).toBe('https://example.com/feed.xml')
  })

  it('supports attributes in any order and JSON Feed', () => {
    expect(discoverFeedUrl(
      "<link href='/feed.json' type='application/feed+json' rel='alternate stylesheet'>",
      'https://example.com/',
    )).toBe('https://example.com/feed.json')
  })

  it('ignores ordinary links and unsafe protocols', () => {
    expect(discoverFeedUrl('<a href="/feed.xml">Feed</a>', 'https://example.com')).toBeNull()
    expect(discoverFeedUrl('<link rel="alternate" type="application/rss+xml" href="javascript:alert(1)">', 'https://example.com')).toBeNull()
  })
})
