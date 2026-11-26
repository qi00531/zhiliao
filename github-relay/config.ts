import { z } from 'zod'

const envSchema = z.object({
  GITHUB_RELAY_DATABASE_URL: z.string().min(1),
  GITHUB_APP_ID: z.coerce.number().int().positive(),
  GITHUB_APP_CLIENT_ID: z.string().min(1),
  GITHUB_APP_CLIENT_SECRET: z.string().min(1),
  GITHUB_APP_PRIVATE_KEY: z.string().min(1),
  GITHUB_APP_SLUG: z.string().regex(/^[A-Za-z0-9-]+$/, 'GITHUB_APP_SLUG must be a GitHub App slug'),
  GITHUB_WEBHOOK_SECRET: z.string().min(32),
  GITHUB_PAYLOAD_KEY: z.string().min(1),
  GITHUB_RELAY_CLIENT_TOKEN: z.string().min(32),
  GITHUB_RELAY_PUBLIC_URL: z.string().url(),
})

export interface GithubRelayConfig {
  databaseUrl: string
  appId: number
  clientId: string
  clientSecret: string
  privateKey: string
  appSlug: string
  webhookSecret: string
  payloadKey: Uint8Array
  clientToken: string
  publicUrl: string
}

const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

function decodePayloadKey(value: string): Uint8Array {
  if (!BASE64_PATTERN.test(value)) {
    throw new Error('GITHUB_PAYLOAD_KEY must be valid base64')
  }
  const decoded = Buffer.from(value, 'base64')
  if (decoded.length !== 32) {
    throw new Error('GITHUB_PAYLOAD_KEY must decode to exactly 32 bytes')
  }
  return new Uint8Array(decoded)
}

function normalizePublicUrl(value: string): string {
  const url = new URL(value)
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('GITHUB_RELAY_PUBLIC_URL must use https')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('GITHUB_RELAY_PUBLIC_URL must not contain credentials, query, or fragment')
  }
  return url.toString().replace(/\/$/, '')
}

export function readGithubRelayConfig(env: NodeJS.ProcessEnv): GithubRelayConfig {
  const parsed = envSchema.safeParse(env)
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? 'environment')))]
    throw new Error(`Invalid GitHub relay configuration: ${fields.join(', ')}`)
  }
  const value = parsed.data
  return {
    databaseUrl: value.GITHUB_RELAY_DATABASE_URL,
    appId: value.GITHUB_APP_ID,
    clientId: value.GITHUB_APP_CLIENT_ID,
    clientSecret: value.GITHUB_APP_CLIENT_SECRET,
    privateKey: value.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, '\n'),
    appSlug: value.GITHUB_APP_SLUG,
    webhookSecret: value.GITHUB_WEBHOOK_SECRET,
    payloadKey: decodePayloadKey(value.GITHUB_PAYLOAD_KEY),
    clientToken: value.GITHUB_RELAY_CLIENT_TOKEN,
    publicUrl: normalizePublicUrl(value.GITHUB_RELAY_PUBLIC_URL),
  }
}
