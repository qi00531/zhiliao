const { app, BrowserWindow, net, protocol, session, shell } = require('electron')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')

app.setName('知了')
protocol.registerSchemesAsPrivileged([{
  scheme: 'zhiliao',
  privileges: { standard: true, secure: true, supportFetchAPI: true },
}])

async function handleRequest(request) {
  const { host, pathname, search } = new URL(request.url)
  if (host !== 'app') return new Response(null, { status: 403 })
  if (pathname.startsWith('/api/')) {
    try {
      return await fetch('http://127.0.0.1:8787' + pathname + search, {
        method: request.method, headers: request.headers, body: request.body,
        duplex: 'half', redirect: 'error', signal: request.signal,
      })
    } catch {
      return Response.json({ error: '无法连接知了本地服务，请检查 8787 端口后刷新。' }, { status: 503 })
    }
  }

  const file = pathname === '/' ? 'index.html' : pathname.slice(1)
  if (file !== 'index.html' && !/^assets\/[\w.-]+$/.test(file)) {
    return new Response(null, { status: 404 })
  }
  return net.fetch(pathToFileURL(join(__dirname, '..', 'dist', file)).href)
}

function openExternal(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(console.error)
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1360, height: 900, minWidth: 960, minHeight: 640,
    backgroundColor: '#f3f0e8', autoHideMenuBar: true,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault()
    openExternal(url)
  })
  await win.loadURL('zhiliao://app/')
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  protocol.handle('zhiliao', handleRequest)
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) void createWindow()
  })
  return createWindow()
}).catch(error => {
  console.error(error)
  app.exit(1)
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
