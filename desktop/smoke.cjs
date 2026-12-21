const { app } = require('electron')
const assert = require('node:assert/strict')

app.setPath('appData', process.env.ZH_TEST_PROFILE)
setTimeout(() => app.exit(1), 30000)
app.once('browser-window-created', (_event, win) => {
  win.webContents.on('did-finish-load', async () => {
    if (win.webContents.getURL() !== 'zhiliao://app/') return
    try {
      const run = code => win.webContents.executeJavaScript(code)
      assert.ok(await run("document.querySelector('#root').innerText.length > 0"))
      assert.equal(await run("typeof window.require"), 'undefined')
      assert.equal(await run("fetch('/.env').then(r => r.status)"), 404)
      if (process.env.ZH_TEST_PHASE === 'write') {
        assert.equal(await run(`fetch('/api/goals', {
          method:'POST', headers:{'content-type':'application/json'},
          body:JSON.stringify({title:'桌面持久化测试'})
        }).then(r => r.status)`), 201)
      }
      assert.deepEqual(await run("fetch('/api/goals').then(r => r.json()).then(d => d.goals.map(g => g.title))"), ['桌面持久化测试'])
      console.log('Desktop smoke passed', process.env.ZH_TEST_PHASE)
    } catch (error) {
      console.error(error)
      process.exitCode = 1
    }
    app.quit()
  })
})
require('./main.cjs')
