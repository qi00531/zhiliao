import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createOpenAiCompatibleAnalyzer } from '../server/analysis/openai-compatible.ts'
import { createAnalysisWorker } from '../server/analysis/worker.ts'
import { assertPublicHttpUrl } from '../server/rss/url-policy.ts'
import { BoardItems } from '../src/board/BoardItems.tsx'
import { startBackend } from '../release/runtime/backend.mjs'

const live = process.argv.includes('--live')
const dir = process.env.BOARD_DATASET_DIR || 'release/board-check'
const preview = process.argv.includes('--preview')
await mkdir(dir, { recursive: true, mode: 0o700 })
const frozen = live ? null : JSON.parse(await readFile(join(dir, 'dataset.json'), 'utf8'))
const rows = frozen?.rows ?? JSON.parse(await readFile('release/board-input.json', 'utf8'))
assert.deepEqual(rows.map(r => r.source), ['bilibili', 'wechat', 'rss'])
const profile = join('release', randomUUID())
const results = {}
const stats = { requests: 0, tokens: 0, failures: 0 }
const config = { baseUrl: 'https://api.deepseek.com', apiKey: process.env.DEEPSEEK_API_KEY || process.env.AI_API_KEY,
  model: process.env.AI_MODEL || 'deepseek-v4-flash', timeoutMs: 90000 }
if (live && !config.apiKey) throw Error('Missing DeepSeek API key')
await mkdir(profile, { mode: 0o700 })
const model = createOpenAiCompatibleAnalyzer(config, async (url, init) => {
  stats.requests++
  const response = await fetch(url, init)
  if (response.ok) stats.tokens += (await response.clone().json()).usage?.total_tokens ?? 0
  else console.error('DeepSeek HTTP', response.status)
  return response
})
async function image(url) {
  const parsed = new URL(await assertPublicHttpUrl(url))
  if (parsed.protocol !== 'https:') throw Error('HTTPS image required')
  const res = await fetch(parsed, { redirect: 'error', signal: AbortSignal.timeout(20000) })
  const mime = res.headers.get('content-type')?.split(';')[0]
  assert.ok(res.ok && /^image\/(jpeg|png|webp|avif|gif)$/.test(mime), 'Missing raster image')
  const parts = []
  let bytes = 0
  for await (const part of res.body) {
    bytes += part.length
    assert.ok(bytes < 5 * 1024 * 1024)
    parts.push(part)
  }
  assert.ok(bytes > 0)
  return 'data:' + mime + ';base64,' + Buffer.concat(parts).toString('base64')
}
let app
try {
  app = await startBackend(profile)
  const assets = {}
  const keys = new Map()
  for (const row of rows) {
    assert.ok(row.title && row.description && row.sourceLabel && row.imageUrl && row.externalId)
    const first = await app.board.ingest(row)
    const again = await app.board.ingest(row)
    assert.ok(first.created && !again.created && first.snapshotId === again.snapshotId)
    keys.set(first.snapshotId, row.source)
    const data = live ? await image(row.imageUrl) : await readFile(join(dir, row.source + '.image'), 'utf8')
    assert.match(data, /^data:image\/(jpeg|png|webp|avif|gif);base64,[A-Za-z0-9+/]+=*$/)
    assets[row.source] = data
  }
  const worker = createAnalysisWorker({ repository: app.analyses, intervalMs: 5000, analyzer: {
    async analyze(input) {
      const key = keys.get(input.snapshotId)
      assert.ok(key && !results[key])
      assert.equal(input.purpose, 'board')
      const output = live ? await model.analyze(input).catch(error => {
        console.error(key, error.code)
        throw error
      }) : frozen.results[key]
      assert.ok(output.summary.trim() && output.categories.length)
      results[key] = output
      console.log(key, output.categories.join(' · '), output.summary)
      return output
    },
  } })
  for (let i = 0; i < rows.length; i++) {
    await worker.runOnce()
    assert.equal(Object.keys(results).length, i + 1, 'Analysis failed or output missing')
  }
  assert.equal(await app.analyses.claimNext(), null)
  await app.close()
  app = null
  app = await startBackend(profile)
  const response = await app.api.inject('/api/board/items')
  assert.equal(response.statusCode, 200)
  const { items } = response.json()
  assert.equal(items.length, rows.length)
  for (const row of rows) {
    const entry = items.find(item => item.source === row.source)
    for (const field of ['title', 'sourceLabel', 'sourceUrl', 'imageUrl', 'publishedAt']) assert.equal(entry[field], row[field])
    assert.equal(entry.status, 'completed')
    assert.equal(entry.summary, results[row.source].summary)
    assert.deepEqual(entry.tags, results[row.source].categories)
  }
  const markup = renderToStaticMarkup(createElement(BoardItems, {
    items: items.map(item => ({ ...item, imageUrl: assets[item.source] })),
  }))
  const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>知了 · 三信源验收</title>
    <style>body{font:16px/1.65 system-ui;color:#263730;max-width:1100px;margin:5vh auto;padding:16px}
    main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(310px,100%),1fr));gap:24px}
    h2{font-size:18px}a{color:inherit;text-decoration:none}a:hover{text-decoration:underline}
    .signal__meta,small{font-size:13px;color:#62776c;margin:12px 0}span{display:inline-block;margin-right:9px}
    *{box-sizing:border-box}main{display:block;max-width:600px}body{background:#f7f8f5}
    ${await readFile('src/board/reading.css','utf8')}</style><h1>知了 · 三信源验收</h1>
    <small>每类一条。摘要依据视频简介、公众号导语或 RSS 摘要生成。点击标题或图片打开来源。</small>
    <main>${markup}</main></html>`
  if (live) {
    for (const row of rows) await writeFile(join(dir, row.source + '.image'), assets[row.source], { mode: 0o600 })
    await writeFile(join(dir, 'dataset.json'), JSON.stringify({ rows, results, stats }, null, 2), { mode: 0o600 })
  }
  await writeFile(join(dir, 'index.html'), page, { mode: 0o600 })
  if (preview || process.argv.includes('--window')) {
    await app.close()
    app = null
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const electron = (await import('electron')).default
    env.BOARD_DATASET_DIR = resolve(dir)
    const run = spawnSync(electron, [preview ? '.' : 'desktop/board-smoke.cjs', '--user-data-dir=' + resolve(profile)], {
      stdio: 'inherit', env, timeout: preview ? undefined : 75000,
    })
    assert.equal(run.status, 0, 'Desktop verification failed')
  }
  console.log('Passed: 6 ingests, 3 snapshots, 3 analyses, 3 rendered entries after restart')
} catch (error) {
  stats.failures++
  throw error
} finally {
  console.log(stats)
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
