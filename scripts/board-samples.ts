import { PGlite } from '@electric-sql/pglite'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fetchArticles, fetchSpace, parseArticles, parseSpace, readOfficialArticles, type SourceRecord } from '../server/board/sources'

// An offline COPY of an existing profile supplies the user's selection, never all chat tables.
const copy = process.env.BOARD_PROFILE_COPY
const biz = process.env.WECHAT_PLAIN_BIZ_DB
if (!copy || !biz) throw Error('Set BOARD_PROFILE_COPY and WECHAT_PLAIN_BIZ_DB')
await access(join(copy, 'database', 'PG_VERSION'))
const db = await PGlite.create(join(copy, 'database'))
const account = await db.query<{ id: string; label: string; baselineTime: number; baselineLocalId: number }>(
  `select account_id id, display_name label, baseline_time "baselineTime", baseline_local_id "baselineLocalId"
   from wechat_official_accounts where workspace_id='default' and selected and baseline_time is not null
   order by selected_at desc limit 1`).finally(() => db.close())
if (!account.rows.length) throw Error('NO_SELECTED_OFFICIAL_ACCOUNT')
function first(name: string, rows: SourceRecord[]) {
  const match = rows.find(row => row.description && row.imageUrl && row.title)
  if (!match) throw Error(name + ': no complete sample')
  return match
}
const mid = process.env.BILIBILI_MID || '517327498'
const feed = process.env.RSS_URL || 'https://blog.github.com/feed/'
const { BOARD_SPACE_RESPONSE: space, BOARD_FEED_RESPONSE: rss } = process.env
// Replay is explicit. Never silently substitute an old response after a live failure.
const rows = [
  first('bilibili', space ? parseSpace(JSON.parse(await readFile(space, 'utf8')), mid) : await fetchSpace(mid)),
  first('wechat', readOfficialArticles(biz, account.rows[0])),
  first('rss', rss ? parseArticles(await readFile(rss, 'utf8'), '', feed) : await fetchArticles(feed)),
]
await mkdir('release', { recursive: true })
await writeFile('release/board-input.json', JSON.stringify(rows, null, 2), { mode: 0o600 })
console.log('Collected', { bilibili: space ? 'replay' : 'live', wechat: 'selected snapshot', rss: rss ? 'replay' : 'live' })
