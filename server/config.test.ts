import { describe, expect, it } from 'vitest'
import { readConfig } from './config'

describe('readConfig', () => {
  it('rejects a missing database URL', () => {
    expect(() => readConfig({})).toThrow('DATABASE_URL')
  })

  it('binds to loopback and applies bounded RSS defaults', () => {
    expect(readConfig({ DATABASE_URL: 'postgres://local/test' })).toEqual({
      databaseUrl: 'postgres://local/test',
      host: '127.0.0.1',
      port: 8787,
      webOrigin: 'http://127.0.0.1:5173',
      fetchTimeoutMs: 10_000,
      maxFeedBytes: 2_097_152,
      maxIntakeFileBytes: 10_485_760,
      collectionIngestKey: null,
      ai: null,
      githubRelay: null,
    })
  })

  it('reads a complete OpenAI-compatible configuration', () => {
    expect(readConfig({
      DATABASE_URL: 'postgres://local/test',
      AI_BASE_URL: 'https://api.example.com/v1',
      AI_API_KEY: 'secret-key',
      AI_MODEL: 'example-model',
    }).ai).toEqual({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'secret-key',
      model: 'example-model',
      timeoutMs: 90_000,
    })
  })

  it('rejects a partial AI configuration', () => {
    expect(() => readConfig({
      DATABASE_URL: 'postgres://local/test',
      AI_BASE_URL: 'https://api.example.com/v1',
    })).toThrow('AI_BASE_URL, AI_API_KEY and AI_MODEL')
  })

  it('includes the local GitHub relay configuration when present', () => {
    expect(readConfig({
      DATABASE_URL: 'postgres://local/test',
      GITHUB_RELAY_URL: 'https://relay.example.com',
      GITHUB_RELAY_CLIENT_TOKEN: 'c'.repeat(32),
      GITHUB_CURRENT_LOGIN: 'qi00531',
    }).githubRelay).toEqual({
      relayUrl: 'https://relay.example.com',
      clientToken: 'c'.repeat(32),
      currentGithubLogin: 'qi00531',
      pollIntervalMs: 15_000,
      timeoutMs: 15_000,
    })
  })

  it('rejects a partial GitHub relay configuration without exposing the token', () => {
    expect(() => readConfig({
      DATABASE_URL: 'postgres://local/test',
      GITHUB_RELAY_URL: 'https://relay.example.com',
    })).toThrow('GITHUB_RELAY_CLIENT_TOKEN')

    const token = 'super-secret-token-value'
    try {
      readConfig({
        DATABASE_URL: 'postgres://local/test',
        GITHUB_RELAY_CLIENT_TOKEN: token,
      })
      throw new Error('expected configuration failure')
    } catch (error) {
      expect(String(error)).not.toContain(token)
    }
  })
})
