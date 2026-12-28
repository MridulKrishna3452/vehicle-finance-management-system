import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron'
import Database from 'better-sqlite3'
import path from 'node:path'
import fs from 'node:fs'
import { createCore, initSchema, LATEST_VERSION, REQUIRED_TABLES, UserError } from './core'
import { detectVersion } from './migrations'

let win: BrowserWindow | null = null
let db: Database.Database
let core: ReturnType<typeof createCore>

const dbPath = () => path.join(app.getPath('userData'), 'vehicle-finance.db')
const recentPath = () => path.join(app.getPath('userData'), 'recent-screens.json')

function openDb() {
  const file = dbPath()
  // keep a safety copy before any schema upgrade
  if (fs.existsSync(file) && fs.statSync(file).size > 0) {
    const probe = new Database(file, { readonly: true })
    const v = detectVersion(probe)
    probe.close()
    if (v > 0 && v < LATEST_VERSION) fs.copyFileSync(file, path.join(app.getPath('userData'), `pre-migration-v${v}-${stamp()}.db`))
  }
  db = new Database(file)
  db.pragma('journal_mode = DELETE')
  db.pragma('synchronous = FULL')
  initSchema(db)
  core = createCore(db)
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

// ---- handlers that need Electron (dialogs, files, backup) ----
const native: Record<string, (p: any) => Promise<any> | any> = {
  'settings:chooseLogo': async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Choose logo', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }] })
    if (r.canceled || !r.filePaths[0]) return null
    const f = r.filePaths[0]
    const size = fs.statSync(f).size
    if (size > 1_000_000) throw new UserError('Logo image is too large (max 1 MB)')
    const ext = path.extname(f).toLowerCase() === '.png' ? 'png' : 'jpeg'
    return `data:image/${ext};base64,${fs.readFileSync(f).toString('base64')}`
  },
  'file:savePdf': async (p) => {
    const name = String(p.name || 'document.pdf').replace(/[\\/:*?"<>|]/g, '_')
    const r = await dialog.showSaveDialog(win!, { title: 'Save PDF', defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (r.canceled || !r.filePath) return null
    fs.writeFileSync(r.filePath, Buffer.from(p.data))
    return r.filePath
  },
  'file:saveText': async (p) => {
    const name = String(p.name || 'file.csv').replace(/[\\/:*?"<>|]/g, '_')
    const r = await dialog.showSaveDialog(win!, { title: 'Save file', defaultPath: name, filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (r.canceled || !r.filePath) return null
    fs.writeFileSync(r.filePath, '\uFEFF' + String(p.text))
    return r.filePath
  },
  'backup:create': async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Select backup folder', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    const file = path.join(r.filePaths[0], `vehicle-finance-backup-${stamp()}.db`)
    await db.backup(file) // SQLite online backup API: consistent copy even while the app is in use
    // verify the copy is complete and readable before reporting success
    let check = 'failed'
    try { const t = new Database(file, { readonly: true, fileMustExist: true }); check = String(t.pragma('integrity_check', { simple: true })); t.close() } catch (e: any) { check = e.message }
    if (check !== 'ok') { try { fs.rmSync(file) } catch { /* ignore */ } throw new UserError('The backup could not be verified and was discarded: ' + check) }
    return { file, size: fs.statSync(file).size, integrity: 'ok' }
  },
  'backup:restore': async (p) => {
    if (!p?.confirm) throw new UserError('Restore must be confirmed')
    const r = await dialog.showOpenDialog(win!, { title: 'Select backup file', properties: ['openFile'], filters: [{ name: 'Backup', extensions: ['db'] }] })
    if (r.canceled || !r.filePaths[0]) return null
    const src = r.filePaths[0]
    // validate the chosen file is a real backup of this app before touching live data
    let ok = false
    try {
      const t = new Database(src, { readonly: true, fileMustExist: true })
      const names = (t.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as { name: string }[]).map((x) => x.name)
      ok = REQUIRED_TABLES.every((n) => names.includes(n)) && (t.pragma('integrity_check', { simple: true }) === 'ok') && detectVersion(t) <= LATEST_VERSION
      t.close()
    } catch { ok = false }
    if (!ok) throw new UserError('The selected file is not a valid Vehicle Finance Manager backup')
    const safety = path.join(app.getPath('userData'), `pre-restore-${stamp()}.db`)
    await db.backup(safety) // safety copy of current data
    db.close()
    const swap = (from: string) => { for (const ext of ['', '-wal', '-shm', '-journal']) if (fs.existsSync(dbPath() + ext)) fs.rmSync(dbPath() + ext); fs.copyFileSync(from, dbPath()) }
    try {
      swap(src)
      openDb() // re-runs migrations for older backups
      const check = String(db.pragma('integrity_check', { simple: true }))
      if (check !== 'ok') throw new Error('integrity check failed: ' + check)
    } catch (e: any) {
      // put the previous data back exactly as it was
      try { db?.close() } catch { /* ignore */ }
      swap(safety)
      openDb()
      throw new UserError('Restore failed and your previous data has been put back. Reason: ' + e.message)
    }
    return { restored: src, safety, integrity: 'ok' }
  },
  'app:dbPath': () => dbPath(),
  'app:dbInfo': () => {
    const f = dbPath()
    const size = (ext: string) => (fs.existsSync(f + ext) ? fs.statSync(f + ext).size : 0)
    const st = fs.statSync(f)
    return {
      path: f, folder: path.dirname(f), connected: !!db?.open, size: size('') + size('-wal'), modified: st.mtime.toISOString(),
      schema_version: db.pragma('user_version', { simple: true }), sqlite: (db.prepare('select sqlite_version() v').get() as any).v,
      journal_mode: db.pragma('journal_mode', { simple: true }),
    }
  },
  'app:showDb': () => shell.showItemInFolder(dbPath()),
  // Home ribbon → Recent: the last visited screens (command ids only), kept in a small file next to the database
  'app:recentGet': () => {
    try { const v = JSON.parse(fs.readFileSync(recentPath(), 'utf8')); return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[a-z_]{1,40}$/.test(x)).slice(0, 10) : [] } catch { return [] }
  },
  'app:recentSet': (p: any) => {
    const ids = Array.isArray(p?.ids) ? p.ids.filter((x: any) => typeof x === 'string' && /^[a-z_]{1,40}$/.test(x)).slice(0, 10) : []
    const tmp = recentPath() + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(ids)); fs.renameSync(tmp, recentPath()) // atomic replace: a crash never leaves a half-written file
    return true
  },
  // light / dark theme: kept in a small file next to the database so it survives restarts
  'app:themeGet': () => readTheme(),
  'app:themeSet': (p: any) => {
    const t = p?.theme === 'dark' ? 'dark' : 'light'
    const tmp = themePath() + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ theme: t })); fs.renameSync(tmp, themePath())
    nativeTheme.themeSource = t // window title bar follows the app theme
    win?.setBackgroundColor(t === 'dark' ? DARK_BG : LIGHT_BG)
    return t
  },
}
const LIGHT_BG = '#F5F7FA', DARK_BG = '#0F1522'
const themePath = () => path.join(app.getPath('userData'), 'theme.json')
const readTheme = (): 'light' | 'dark' => { try { return JSON.parse(fs.readFileSync(themePath(), 'utf8'))?.theme === 'dark' ? 'dark' : 'light' } catch { return 'light' } }

function registerIpc() {
  ipcMain.handle('api', async (e, channel: string, payload: any) => {
    if (e.senderFrame?.parent !== null && e.senderFrame !== win?.webContents.mainFrame) return { ok: false, error: 'Blocked' }
    try {
      const fn = native[channel] ?? core.handlers[channel]
      if (!fn) return { ok: false, error: 'Unknown operation' }
      return { ok: true, data: await fn(payload ?? {}) }
    } catch (err: any) {
      const msg = String(err?.message ?? err)
      if (!(err instanceof UserError)) console.error(channel, err)
      if (/UNIQUE constraint/.test(msg)) return { ok: false, error: 'This record already exists (duplicate value).' }
      return { ok: false, error: err instanceof UserError ? msg : 'Operation failed: ' + msg }
    }
  })
}

function createWindow() {
  const theme = readTheme()
  nativeTheme.themeSource = theme
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1100, minHeight: 680,
    title: 'Vehicle Finance Manager', backgroundColor: theme === 'dark' ? DARK_BG : LIGHT_BG, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true },
  })
  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
  app.whenReady().then(() => {
    openDb()
    registerIpc()
    createWindow()
  })
  app.on('window-all-closed', () => { try { db?.close() } catch {} app.quit() })
}
