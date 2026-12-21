const { app } = require('electron')
const { createServer } = require('node:http')
const assert = require('node:assert/strict')

const server = createServer(async (req, res) => {
  if (req.url !== '/api/probe?q=1') return res.writeHead(503).end('{}')
  let body = ''
  for await (const chunk of req) body += chunk
  res.end(req.method + ':' + body)
})
server.on('error', error => {
  console.error(error.message)
  app.exit(1)
})
server.listen(8787, '127.0.0.1')
setTimeout(() => app.exit(1), 20000)
app.once('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const run = code => win.webContents.executeJavaScript(code)
      assert.ok(await run("document.querySelector('#root').innerText.length > 0"))
      assert.equal(await run("typeof window.require"), 'undefined')
      assert.equal(await run("fetch('/api/probe?q=1').then(r => r.text())"), 'GET:')
      assert.equal(await run("fetch('/api/probe?q=1', {method:'POST', body:'ok'}).then(r => r.text())"), 'POST:ok')
      assert.equal(await run("fetch('/.env').then(r => r.status)"), 404)
      console.log('Desktop smoke passed')
      app.exit(0)
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
})
require('./main.cjs')
