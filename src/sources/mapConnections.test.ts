import { describe, expect, it } from 'vitest'
import { mapSourceConnections } from './mapConnections'

const base = {
  rssSources: [],
  github: null,
  githubError: null,
  wechat: null,
  wechatError: null,
  official: null,
  officialError: null,
  chatgpt: { configured: false },
  collections: { configured: false },
}

describe('mapSourceConnections', () => {
  it('always returns the six sources in product order', () => {
    expect(mapSourceConnections(base).map((source) => source.id)).toEqual([
      'rss', 'github', 'wechat-groups', 'wechat-official', 'chatgpt', 'collections',
    ])
  })

  it('maps RSS to running, paused, attention or disconnected', () => {
    expect(mapSourceConnections(base)[0].status).toBe('disconnected')
    expect(mapSourceConnections({ ...base, rssSources: [
      { id: '1', title: 'A', url: 'https://a.test/feed', status: 'active', frequency: 'adaptive' },
    ] })[0]).toMatchObject({ status: 'running', canToggle: true })
    expect(mapSourceConnections({ ...base, rssSources: [
      { id: '1', title: 'A', url: 'https://a.test/feed', status: 'paused', frequency: 'adaptive' },
    ] })[0].status).toBe('paused')
    expect(mapSourceConnections({ ...base, rssSources: [
      { id: '1', title: 'A', url: 'https://a.test/feed', status: 'error', frequency: 'adaptive' },
    ] })[0].status).toBe('attention')
  })

  it('does not offer fake toggles where no pause API exists', () => {
    const values = mapSourceConnections({
      ...base,
      github: { status: 'connected', repositoryCount: 1, managementUrl: null },
      wechat: { status: 'connected', lastRun: null, analysis: null, insights: [] },
      official: { status: 'connected', selectedCount: 1, lastSuccessAt: null, frequency: 'immediate' },
      chatgpt: { configured: true }, collections: { configured: true },
    })
    expect(values.filter((value) => value.id !== 'rss').every((value) => !value.canToggle)).toBe(true)
  })

  it('marks only collections and likes as experimental', () => {
    expect(mapSourceConnections(base).filter((source) => source.experimental).map((source) => source.id))
      .toEqual(['collections'])
  })
})
