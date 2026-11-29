const { app, BrowserWindow, dialog, session, shell } = require('electron')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const isPackaged = app.isPackaged
const root = isPackaged ? app.getAppPath() : path.resolve(__dirname, '..')
const distRoot = path.join(root, 'dist')
const modelsRoot = path.join(root, 'assets', 'models')
const localAssets = new Map()
let server

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
}

function safePath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0])
  const candidate = path.resolve(distRoot, `.${decoded === '/' ? '/index.html' : decoded}`)
  return candidate.startsWith(`${distRoot}${path.sep}`) ? candidate : null
}

function indexLocalModels() {
  if (!fs.existsSync(modelsRoot)) return
  for (const name of fs.readdirSync(modelsRoot)) {
    if (!/\.glb$/i.test(name)) continue
    const file = path.join(modelsRoot, name)
    if (!fs.statSync(file).isFile()) continue
    const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    localAssets.set(`/manus-storage/game/sha256/${hash}.glb`, file)
  }
}

function startStaticServer() {
  server = http.createServer((request, response) => {
    const requestedUrl = (request.url || '/').split('?')[0]
    const requested = localAssets.get(requestedUrl) || safePath(request.url || '/')
    let file = requested
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(distRoot, 'index.html')
    try {
      const ext = path.extname(file).toLowerCase()
      response.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' || ext === '.json' ? 'no-cache' : 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      })
      fs.createReadStream(file).pipe(response)
    } catch {
      response.writeHead(500).end('CHIRUZ desktop server error')
    }
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
}

async function createWindow() {
  if (!fs.existsSync(path.join(distRoot, 'index.html'))) {
    await dialog.showMessageBox({ type: 'error', title: 'CHIRUZ', message: 'No se encontró el build del juego.', detail: 'Ejecuta primero pnpm desktop:build.' })
    app.quit()
    return
  }
  indexLocalModels()
  const port = await startStaticServer()
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#090a0f',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.on('closed', () => { if (server) server.close() })
  await window.loadURL(`http://127.0.0.1:${port}/`)
  if (process.env.CHIRUZ_DEVTOOLS === '1') window.webContents.openDevTools({ mode: 'detach' })
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  await createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow() })
}).catch(error => {
  console.error(error)
  app.quit()
})

app.on('window-all-closed', () => {
  if (server) server.close()
  if (process.platform !== 'darwin') app.quit()
})
