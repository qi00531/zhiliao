// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readGithubRelayConfig } from './config'

const token = 'c'.repeat(32)
const valid = {
  GITHUB_RELAY_URL: 'https://relay.example.com/',
  GITHUB_RELAY_CLIENT_TOKEN: token,
}

describe('readGithubRelayConfig', () => {
  it('returns null when the relay is not configured', () => {
    expect(readGithubRelayConfig({}, 'test')).toBeNull()
  })

  it('requires the URL and token together without exposing the token', () => {
    expect(() => readGithubRelayConfig({ GITHUB_RELAY_URL: 'https://relay.example.com' }, 'test'))
      .toThrow('GITHUB_RELAY_CLIENT_TOKEN')
    expect(() => readGithubRelayConfig({ GITHUB_RELAY_CLIENT_TOKEN: token }, 'test'))
      .toThrow('GITHUB_RELAY_URL')

    const secret = 'super-secret-token-value'
    try {
      readGithubRelayConfig({ GITHUB_RELAY_URL: 'not-a-url', GITHUB_RELAY_CLIENT_TOKEN: secret }, 'test')
      throw new Error('expected configuration failure')
    } catch (error) {
      expect(String(error)).not.toContain(secret)
    }
  })

  it('parses the relay URL and applies polling defaults', () => {
    expect(readGithubRelayConfig(valid, 'test')).toEqual({
      relayUrl: 'https://relay.example.com',
      clientToken: token,
      currentGithubLogin: null,
      pollIntervalMs: 15_000,
      timeoutMs: 15_000,
    })
  })

  it('reads the current GitHub login when configured', () => {
    expect(readGithubRelayConfig({ ...valid, GITHUB_CURRENT_LOGIN: 'qi00531' }, 'test')?.currentGithubLogin)
      .toBe('qi00531')
    expect(() => readGithubRelayConfig({ ...valid, GITHUB_CURRENT_LOGIN: 'bad login' }, 'test'))
      .toThrow('GITHUB_CURRENT_LOGIN')
  })

  it('allows loopback HTTP only in test and development', () => {
    const local = { GITHUB_RELAY_URL: 'http://127.0.0.1:8788', GITHUB_RELAY_CLIENT_TOKEN: token }
    expect(readGithubRelayConfig(local, 'test')?.relayUrl).toBe('http://127.0.0.1:8788')
    expect(readGithubRelayConfig(local, 'development')?.relayUrl).toBe('http://127.0.0.1:8788')
    expect(() => readGithubRelayConfig(local, 'production')).toThrow('https')
    expect(() => readGithubRelayConfig({
      GITHUB_RELAY_URL: 'http://relay.example.com',
      GITHUB_RELAY_CLIENT_TOKEN: token,
    }, 'test')).toThrow('https')
  })

  it('rejects credentials embedded in the relay URL', () => {
    expect(() => readGithubRelayConfig({
      GITHUB_RELAY_URL: 'https://user:pass@relay.example.com',
      GITHUB_RELAY_CLIENT_TOKEN: token,
    }, 'test')).toThrow('credentials')
  })

  it('reads bounded interval and timeout overrides', () => {
    expect(readGithubRelayConfig({
      ...valid,
      GITHUB_RELAY_POLL_INTERVAL_MS: '5000',
      GITHUB_RELAY_TIMEOUT_MS: '8000',
    }, 'test')).toMatchObject({ pollIntervalMs: 5000, timeoutMs: 8000 })

    expect(() => readGithubRelayConfig({
      ...valid,
      GITHUB_RELAY_POLL_INTERVAL_MS: '10',
    }, 'test')).toThrow('GITHUB_RELAY_POLL_INTERVAL_MS')
    expect(() => readGithubRelayConfig({
      ...valid,
      GITHUB_RELAY_TIMEOUT_MS: '0',
    }, 'test')).toThrow('GITHUB_RELAY_TIMEOUT_MS')
  })
})
