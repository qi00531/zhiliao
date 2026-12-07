// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { DEFAULT_AUTHORIZED_GROUP, readWechatConfig } from './config'

describe('readWechatConfig', () => {
  it('defaults to the authorized group and a 5-10s poll interval', () => {
    expect(readWechatConfig({ WECHAT_ACCOUNT_DIR: '/data/wxid_a' })).toEqual({
      accountDirectory: '/data/wxid_a',
      dataRoot: null,
      accountId: null,
      authorizedGroup: DEFAULT_AUTHORIZED_GROUP,
      keyHelperPath: null,
      stateDirectory: null,
      pollIntervalMs: 7000,
      officialAccountPollIntervalMs: 15000,
    })
    expect(DEFAULT_AUTHORIZED_GROUP).toBe('Future makers黑客松参赛选手群')
  })

  it('rejects ambiguous account selection', () => {
    expect(() => readWechatConfig({
      WECHAT_ACCOUNT_DIR: '/data/wxid_a',
      WECHAT_DB_ROOT: '/data',
    })).toThrow('only one')
  })

  it('bounds the poll interval', () => {
    expect(() => readWechatConfig({ WECHAT_DB_ROOT: '/data', WECHAT_POLL_INTERVAL_MS: '200' })).toThrow()
    expect(() => readWechatConfig({ WECHAT_DB_ROOT: '/data', WECHAT_POLL_INTERVAL_MS: '120000' })).toThrow()
  })

  it('reads and bounds the official account poll interval', () => {
    expect(readWechatConfig({
      WECHAT_DB_ROOT: '/data',
      WECHAT_OFFICIAL_POLL_INTERVAL_MS: '10000',
    }).officialAccountPollIntervalMs).toBe(10000)
    expect(() => readWechatConfig({ WECHAT_DB_ROOT: '/data', WECHAT_OFFICIAL_POLL_INTERVAL_MS: '9999' })).toThrow()
    expect(() => readWechatConfig({ WECHAT_DB_ROOT: '/data', WECHAT_OFFICIAL_POLL_INTERVAL_MS: '30001' })).toThrow()
  })

  it('reads an explicit helper path and account id', () => {
    expect(readWechatConfig({
      WECHAT_DB_ROOT: 'D:/App/xwechat_files',
      WECHAT_ACCOUNT_ID: 'wxid_zq7nfchk805n22_52af',
      WECHAT_KEY_HELPER: 'server/wechat/windows/key-helper.ps1',
      WECHAT_STATE_DIR: 'local-private/wechat-state',
      WECHAT_AUTHORIZED_GROUP: '另一个授权群',
    })).toMatchObject({
      dataRoot: 'D:/App/xwechat_files',
      accountId: 'wxid_zq7nfchk805n22_52af',
      keyHelperPath: 'server/wechat/windows/key-helper.ps1',
      stateDirectory: 'local-private/wechat-state',
      authorizedGroup: '另一个授权群',
    })
  })
})
