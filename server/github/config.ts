const DEFAULT_POLL_INTERVAL_MS = 15_000
const DEFAULT_TIMEOUT_MS = 15_000
const MIN_INTERVAL_MS = 1_000
const MAX_INTERVAL_MS = 300_000

export interface GithubRelayConfig {
  relayUrl: string
  clientToken: string
  currentGithubLogin: string | null
  pollIntervalMs: number
  timeoutMs: number
}

function readBoundedMilliseconds(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
): number {
  const raw = env[name]?.trim()
  if (!raw) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < MIN_INTERVAL_MS || value > MAX_INTERVAL_MS) {
    throw new Error(`${name} must be an integer between ${MIN_INTERVAL_MS} and ${MAX_INTERVAL_MS}`)
  }
  return value
}

export function readGithubRelayConfig(
  env: NodeJS.ProcessEnv,
  environment = env.NODE_ENV ?? process.env.NODE_ENV ?? 'development',
): GithubRelayConfig | null {
  const urlValue = env.GITHUB_RELAY_URL?.trim()
  const tokenValue = env.GITHUB_RELAY_CLIENT_TOKEN?.trim()
  if (!urlValue && !tokenValue) return null
  if (!urlValue || !tokenValue) {
    throw new Error('GITHUB_RELAY_URL and GITHUB_RELAY_CLIENT_TOKEN must be configured together')
  }

  let url: URL
  try {
    url = new URL(urlValue)
  } catch {
    throw new Error('GITHUB_RELAY_URL must be a valid URL')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('GITHUB_RELAY_URL must use http or https')
  }
  const loopback = url.hostname === 'localhost'
    || url.hostname === '127.0.0.1'
    || url.hostname === '[::1]'
    || url.hostname === '::1'
  if (url.protocol === 'http:' && !(loopback && (environment === 'test' || environment === 'development'))) {
    throw new Error('GITHUB_RELAY_URL must use https')
  }
  if (url.username || url.password) {
    throw new Error('GITHUB_RELAY_URL must not contain credentials')
  }
  const currentGithubLogin = env.GITHUB_CURRENT_LOGIN?.trim() || null
  if (currentGithubLogin && !/^[A-Za-z0-9-]{1,100}$/.test(currentGithubLogin)) {
    throw new Error('GITHUB_CURRENT_LOGIN must be a GitHub login')
  }

  return {
    relayUrl: url.toString().replace(/\/$/, ''),
    clientToken: tokenValue,
    currentGithubLogin,
    pollIntervalMs: readBoundedMilliseconds(env, 'GITHUB_RELAY_POLL_INTERVAL_MS', DEFAULT_POLL_INTERVAL_MS),
    timeoutMs: readBoundedMilliseconds(env, 'GITHUB_RELAY_TIMEOUT_MS', DEFAULT_TIMEOUT_MS),
  }
}
