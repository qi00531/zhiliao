const { app, BrowserWindow, dialog, net, protocol, session, shell } = require('electron')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')

app.setName('知了')
app.setPath('userData', join(app.getPath('appData'), 'Zhiliao'))
let backend
let startup
let quitting = false
protocol.registerSchemesAsPrivileged([{
  scheme: 'zhiliao',
  privileges: { standard: true, secure: true, supportFetchAPI: true },
}])

async function handleRequest(request) {
  const { host, pathname, search } = new URL(request.url)
  if (host !== 'app') return new Response(null, { status: 403 })
  if (pathname.startsWith('/api/')) {
    const result = await backend.api.inject({
      method: request.method, url: pathname + search,
      headers: Object.fromEntries(request.headers),
      payload: request.body ? Buffer.from(await request.arrayBuffer()) : undefined,
    })
    const empty = [204, 205, 304].includes(result.statusCode) || request.method === 'HEAD'
    return new Response(empty ? null : result.rawPayload, {
      status: result.statusCode, headers: result.headers,
    })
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

async function start() {
  const { startBackend } = await import('../release/runtime/backend.mjs')
  backend = await startBackend(app.getPath('userData'))
  if (quitting) return
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  protocol.handle('zhiliao', handleRequest)
  await createWindow()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  app.on('activate', () => {
    if (backend && !quitting && !BrowserWindow.getAllWindows().length) void createWindow()
  })
  app.on('before-quit', event => {
    event.preventDefault()
    if (quitting) return
    quitting = true
    void startup.finally(async () => {
      try {
        await backend?.close()
        app.exit(process.exitCode || 0)
      } catch (error) {
        console.error(error)
        app.exit(1)
      }
    })
  })
  startup = app.whenReady().then(start).catch(error => {
    console.error(error)
    if (app.isPackaged) dialog.showErrorBox('知了启动失败', error.message)
    process.exitCode = 1
    app.quit()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
