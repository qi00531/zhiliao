// @vitest-environment node
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../../db/migrate'
import { InformationRepository } from '../../information/repository'
import { registerWechatOfficialAccountRoutes } from '../../routes/wechat-official-accounts'
import { OfficialAccountRepository } from './repository'
import type { OfficialAccountNotification } from './types'

const describeDatabase = process.env.TEST_DATABASE_URL ? describe : describe.skip
const workspaceId = `official-flow-${randomUUID()}`
let pool: Pool
let repository: OfficialAccountRepository

describeDatabase('WeChat official account metadata flow', () => {
  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
    await migrate(pool)
    repository = new OfficialAccountRepository(pool, new InformationRepository(pool, workspaceId), workspaceId)
  })

  afterAll(async () => {
    if (!pool) return
    await pool.query('delete from wechat_official_insights where workspace_id=$1', [workspaceId])
    await pool.query('delete from wechat_official_batches where workspace_id=$1', [workspaceId])
    await pool.query('delete from wechat_official_articles where workspace_id=$1', [workspaceId])
    await pool.query('delete from wechat_official_accounts where workspace_id=$1', [workspaceId])
    await pool.query('delete from information_sources where workspace_id=$1', [workspaceId])
    await pool.end()
  })

  it('persists selected metadata, freezes one batch and never duplicates history', async () => {
    await repository.upsertDiscoveredAccounts([
      { accountId: 'gh_selected', displayName: '已选择公众号', hasMessageTable: true },
      { accountId: 'gh_other', displayName: '未选择公众号', hasMessageTable: true },
    ])
    await repository.setSelected('gh_selected', true, { receivedAtSeconds: 100, localId: 7 })
    const receivedAt = new Date(Date.now() - 120_000)
    const notification: OfficialAccountNotification = {
      accountId: 'gh_selected', notificationId: 'biz:200', receivedAt,
      sourceTable: 'Msg_fixture', sourceLocalId: 8,
      articles: [1, 2].map((position) => ({
        articleId: `biz:200:${position}`, accountId: 'gh_selected', notificationId: 'biz:200', position,
        title: position === 1 ? 'GitHub App 权限设计' : '桌面端 OAuth 接入',
        sourceUrl: `https://mp.weixin.qq.com/s/article-${position}`,
        publishedAt: receivedAt, receivedAt, sourceTable: 'Msg_fixture', sourceLocalId: 8,
      })),
    }
    const ignored: OfficialAccountNotification = {
      ...notification, accountId: 'gh_other', notificationId: 'other:201',
      articles: notification.articles.map((article) => ({ ...article, accountId: 'gh_other', articleId: `other:${article.position}` })),
    }
    await expect(repository.ingestNotifications([notification, ignored], new Map([
      ['gh_selected', { receivedAtSeconds: 200, localId: 8 }],
    ]))).resolves.toEqual({ inserted: 2 })

    const articles = await repository.listArticles({ limit: 10 })
    expect(articles).toHaveLength(2)
    expect(articles.every((article) => article.account_id === 'gh_selected')).toBe(true)
    const snapshots = await pool.query(
      `select count(*)::int count from information_sources s join information_documents d on d.source_id=s.id
       join information_snapshots snap on snap.document_id=d.id where s.workspace_id=$1`, [workspaceId],
    )
    expect(snapshots.rows[0].count).toBe(2)

    const batchId = await repository.claimBatch(new Date())
    expect(batchId).toBeTruthy()
    const input = await repository.loadBatchInput(batchId!, [{ id: 'g1', title: '开发 GitHub 信源' }])
    expect(input.articles).toHaveLength(2)
    await repository.completeBatch(batchId!, [{
      title: 'GitHub 信源接入资料', detail: '两篇标题都与当前 GitHub 信源目标直接相关',
      sourceArticleIds: input.articles.map((article) => article.articleId), normalizedKey: 'fixture-key',
    }], 'fixture-model')

    const insight = (await repository.listInsights())[0]
    const app = Fastify(); registerWechatOfficialAccountRoutes(app, repository)
    const detail = (await app.inject(`/api/wechat/official-accounts/insights/${insight.id}`)).json()
    expect(detail.sources.map((source: { source_url: string }) => source.source_url)).toEqual([
      'https://mp.weixin.qq.com/s/article-1', 'https://mp.weixin.qq.com/s/article-2',
    ])
    await app.close()

    await repository.ingestNotifications([notification], new Map([['gh_selected', { receivedAtSeconds: 200, localId: 8 }]]))
    expect(await repository.listArticles({ limit: 10 })).toHaveLength(2)
    expect(await repository.listInsights()).toHaveLength(1)
    await repository.setSelected('gh_selected', false, null)
    expect(await repository.listArticles({ limit: 10 })).toHaveLength(2)
  })
})
