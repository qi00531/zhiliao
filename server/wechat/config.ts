import { z } from 'zod'
import { resolveWechatAccountDirectory } from './snapshot'

export const DEFAULT_AUTHORIZED_GROUP = 'Future makers黑客松参赛选手群'

const schema = z.object({
  WECHAT_ACCOUNT_DIR: z.string().min(1).optional(),
  WECHAT_DB_ROOT: z.string().min(1).optional(),
  WECHAT_ACCOUNT_ID: z.string().min(1).optional(),
  WECHAT_AUTHORIZED_GROUP: z.string().min(1).default(DEFAULT_AUTHORIZED_GROUP),
  WECHAT_KEY_HELPER: z.string().min(1).optional(),
  WECHAT_STATE_DIR: z.string().min(1).optional(),
  WECHAT_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).max(60_000).default(7000),
  WECHAT_OFFICIAL_POLL_INTERVAL_MS: z.coerce.number().int().min(10_000).max(30_000).default(15_000),
})

export interface WechatConfig {
  accountDirectory: string | null
  dataRoot: string | null
  accountId: string | null
  authorizedGroup: string
  keyHelperPath: string | null
  stateDirectory: string | null
  pollIntervalMs: number
  officialAccountPollIntervalMs: number
}

export function readWechatConfig(env: NodeJS.ProcessEnv): WechatConfig {
  const value = schema.parse(env)
  if (value.WECHAT_ACCOUNT_DIR && value.WECHAT_DB_ROOT) {
    throw new Error('Set only one of WECHAT_ACCOUNT_DIR or WECHAT_DB_ROOT')
  }
  return {
    accountDirectory: value.WECHAT_ACCOUNT_DIR ?? null,
    dataRoot: value.WECHAT_DB_ROOT ?? null,
    accountId: value.WECHAT_ACCOUNT_ID ?? null,
    authorizedGroup: value.WECHAT_AUTHORIZED_GROUP,
    keyHelperPath: value.WECHAT_KEY_HELPER ?? null,
    stateDirectory: value.WECHAT_STATE_DIR ?? null,
    pollIntervalMs: value.WECHAT_POLL_INTERVAL_MS,
    officialAccountPollIntervalMs: value.WECHAT_OFFICIAL_POLL_INTERVAL_MS,
  }
}

export async function resolveConfiguredAccount(config: WechatConfig) {
  if (config.accountDirectory) return config.accountDirectory
  if (!config.dataRoot) throw new Error('WECHAT_ACCOUNT_DIR or WECHAT_DB_ROOT is required')
  return resolveWechatAccountDirectory(config.dataRoot, config.accountId ?? undefined)
}
