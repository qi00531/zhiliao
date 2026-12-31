const { app } = require('electron')
const { readFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')

assert.ok(app.commandLine.getSwitchValue('user-data-dir'), 'Use a disposable board profile')
const { rows, results } = JSON.parse(readFileSync(require('node:path').join(process.env.BOARD_DATASET_DIR, 'dataset.json'), 'utf8'))
setTimeout(() => app.exit(1), 60000)
app.once('browser-window-created', (_, win) => {
  win.webContents.on('did-finish-load', async () => {
    if (win.webContents.getURL() !== 'zhiliao://app/') return
    try {
      const run = code => win.webContents.executeJavaScript(code)
      for (let i = 0; i < 100 && await run("document.querySelectorAll('article[data-source]').length") < 3; i++) await wait(100)
      const cards = await run(`Promise.all(Array.from(document.querySelectorAll('article[data-source]'),async node=>{
        const img = node.querySelector('img')
        img.loading='eager'
        await img.decode().catch(()=>{})
        return { source:node.dataset.source, title:node.querySelector('h2').textContent,
          href:node.querySelector('a').href, image:img.src, width:img.naturalWidth, summary:node.querySelector('p').textContent,
          tags:Array.from(node.querySelectorAll('.reading-detail span'),s=>s.textContent) }
      }))`)
      assert.equal(cards.length, 3)
      assert.equal(await run("document.querySelectorAll('.reading-card .stamp--covered i').length"), 3)
      await run("document.querySelector('.reading-edge').click()")
      assert.ok(await run("document.querySelector('.reading-drawer').open"))
      await run("document.querySelector('.reading-close').click()")
      if (process.env.BOARD_SCREENSHOT) require('node:fs').writeFileSync(process.env.BOARD_SCREENSHOT, (await win.webContents.capturePage()).resize({width:850}).toPNG())
      for (const row of rows) {
        const card = cards.find(c => c.source === row.source)
        assert.equal(card.title, row.title)
        assert.equal(card.href, new URL(row.sourceUrl).href)
        assert.equal(card.image, new URL(row.imageUrl).href)
        assert.equal(card.summary, results[row.source].summary)
        assert.deepEqual(card.tags, results[row.source].categories)
        console.log('Desktop verified', row.source, 'image width', card.width)
      }
      assert.ok(cards.every(c => c.width > 0), 'A remote image failed to load')
    } catch (error) {
      console.error(error)
      process.exitCode = 1
    }
    app.quit()
  })
})
require('./main.cjs')
