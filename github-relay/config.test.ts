// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readGithubRelayConfig } from './config'

const valid = {
  GITHUB_RELAY_DATABASE_URL: 'postgres://relay',
  GITHUB_APP_ID: '123',
  GITHUB_APP_CLIENT_ID: 'Iv1.test',
  GITHUB_APP_CLIENT_SECRET: 'client-secret',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\ntest\n-----END PRIVATE KEY-----',
  GITHUB_APP_SLUG: 'zhiliao-github-relay-dev',
  GITHUB_WEBHOOK_SECRET: 'w'.repeat(32),
  GITHUB_PAYLOAD_KEY: Buffer.alloc(32, 7).toString('base64'),
  GITHUB_RELAY_CLIENT_TOKEN: 'c'.repeat(32),
  GITHUB_RELAY_PUBLIC_URL: 'https://github-connector.example.com',
}

describe('readGithubRelayConfig', () => {
  it('parses a complete portable relay configuration', () => {
    expect(readGithubRelayConfig(valid)).toMatchObject({
      appId: 123,
      appSlug: 'zhiliao-github-relay-dev',
      publicUrl: valid.GITHUB_RELAY_PUBLIC_URL,
    })
  })
  it('rejects a payload key that is not exactly 32 bytes', () => {
    expect(() => readGithubRelayConfig({ ...valid, GITHUB_PAYLOAD_KEY: Buffer.alloc(31).toString('base64') })).toThrow('GITHUB_PAYLOAD_KEY')
  })
  it('does not expose secret values in errors', () => {
    expect(() => readGithubRelayConfig({ ...valid, GITHUB_WEBHOOK_SECRET: '' })).toThrowError(expect.not.stringContaining('client-secret'))
  })
})
