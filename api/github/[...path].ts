import { Pool } from 'pg'
import { createVercelAdapter } from '../../github-relay/adapters/vercel'
import { readGithubRelayConfig } from '../../github-relay/config'
import { createGithubRelayCore } from '../../github-relay/core'
import { hashClientToken } from '../../github-relay/crypto'
import { GithubApi } from '../../github-relay/github-api'
import { GithubInstallService } from '../../github-relay/install'
import { GithubRelayRepository } from '../../github-relay/repository'

const workspaceId = process.env.GITHUB_RELAY_WORKSPACE_ID?.trim() || 'default'

type Adapter = (request: Request) => Promise<Response>
let adapterPromise: Promise<Adapter> | null = null

async function buildAdapter(): Promise<Adapter> {
  const config = readGithubRelayConfig(process.env)
  const pool = new Pool({ connectionString: config.databaseUrl, max: 5 })
  const repository = new GithubRelayRepository(pool)
  const clientTokenHash = hashClientToken(config.clientToken)
  await repository.registerClient(workspaceId, clientTokenHash)

  const api = new GithubApi({
    appId: config.appId,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    privateKey: config.privateKey,
    fetch: (url, init) => globalThis.fetch(url, init),
  })
  const install = new GithubInstallService({
    repository,
    api,
    clientId: config.clientId,
    publicUrl: config.publicUrl,
  })
  const core = createGithubRelayCore({
    repository,
    install,
    workspaceId,
    webhookSecret: config.webhookSecret,
    payloadKey: config.payloadKey,
    clientTokenHash,
  })
  return createVercelAdapter(core)
}

function getAdapter(): Promise<Adapter> {
  if (!adapterPromise) {
    adapterPromise = buildAdapter().catch((error: unknown) => {
      adapterPromise = null
      throw error
    })
  }
  return adapterPromise
}

export default async function handler(request: Request): Promise<Response> {
  return (await getAdapter())(request)
}
