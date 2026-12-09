import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, protocol, safeStorage, screen, systemPreferences, Tray } from 'electron'
import electronUpdater from 'electron-updater'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ASR_PROVIDERS, createAgent, DEFAULT_PERSONA, listVoices, LLM_PROVIDERS, WAFFLE_MODELS } from './agent.js'
import { createUpdater } from './updater.cjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const preload = path.join(root, 'src/preload.cjs')
const page = (name) => `aniwaffle://app/src/renderer/${name}.html`

// The pages load as aniwaffle://app/… so they are a secure context (microphone, AudioWorklet) and can fetch their assets.
protocol.registerSchemesAsPrivileged([{ scheme: 'aniwaffle', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
if (!app.requestSingleInstanceLock()) app.quit()

// ---------- settings: plain JSON, keys encrypted with the OS keychain (safeStorage) ----------

const DEFAULTS = {
  aniwaffle: { baseUrl: 'https://aniwaffle.com', voiceId: 'builtin_voice_051', model: 'waffle:0.1-flash-preview' },
  llm: { provider: 'openai', model: '', baseURL: '' },
  asr: { provider: 'soniox', language: '' },
  persona: '', // empty = DEFAULT_PERSONA, so a new default reaches everyone who never edited it
}
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json')
let stored = { ...structuredClone(DEFAULTS), keys: {} }

function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
    for (const k of ['aniwaffle', 'llm', 'asr']) stored[k] = { ...DEFAULTS[k], ...saved[k] }
    stored.persona = saved.persona || ''
    stored.keys = saved.keys ?? {}
  } catch {}
}

const keyName = (kind, provider) => (kind === 'aniwaffle' ? 'aniwaffle' : `${kind}:${provider}`)
function getKey(name) {
  try {
    return stored.keys[name] ? safeStorage.decryptString(Buffer.from(stored.keys[name], 'base64')) : ''
  } catch {
    return '' // the keychain refused (e.g. saved by another build of the app): ask for the key again
  }
}
function setKey(name, value) {
  if (value) stored.keys[name] = safeStorage.encryptString(value).toString('base64')
  else delete stored.keys[name]
}

/** What the session runs with: saved settings, then env vars for development (ANIWAFFLE_API_KEY, DESKTOP_CHARACTER_LLM_*). */
function effectiveConfig() {
  const env = process.env
  const llm = env.DESKTOP_CHARACTER_LLM_PROVIDER && !getKey(keyName('llm', stored.llm.provider))
    ? { provider: env.DESKTOP_CHARACTER_LLM_PROVIDER, model: env.DESKTOP_CHARACTER_LLM_MODEL ?? '', baseURL: env.DESKTOP_CHARACTER_LLM_BASE_URL ?? '', apiKey: env.DESKTOP_CHARACTER_LLM_API_KEY ?? '' }
    : { ...stored.llm, apiKey: getKey(keyName('llm', stored.llm.provider)) }
  const asrKey = stored.asr.provider === 'none' ? '' : getKey(keyName('asr', stored.asr.provider))
  return {
    aniwaffle: {
      ...stored.aniwaffle,
      apiKey: getKey('aniwaffle') || env.ANIWAFFLE_API_KEY || '',
      baseUrl: getKey('aniwaffle') ? stored.aniwaffle.baseUrl : env.ANIWAFFLE_URL || stored.aniwaffle.baseUrl,
    },
    llm,
    asr: { ...stored.asr, apiKey: asrKey },
    persona: stored.persona,
  }
}

function missing(cfg) {
  const out = []
  if (!cfg.aniwaffle.apiKey) out.push('Aniwaffle API key')
  if (!cfg.llm.apiKey && !LLM_PROVIDERS[cfg.llm.provider]?.noKey) out.push('LLM key')
  if (!cfg.llm.model && !LLM_PROVIDERS[cfg.llm.provider]?.model) out.push('LLM 模型')
  return out
}

// ---------- the agent ----------

let win, settingsWin, tray, agent
let closingAgent // the window's playback reports still go to it while it closes
let reconnect
let mode = 'ptt'
// From any app: press once to start talking, again to send. Electron's global shortcuts only see the press,
// so holding to talk would need a keyboard hook and macOS's Input Monitoring permission.
const SHORTCUT = 'Alt+Shift+Space'
let shortcutOk = false
let queue = Promise.resolve()
const send = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload) }

function status(extra = {}) {
  const cfg = effectiveConfig()
  send('status', { mode, hasAsr: Boolean(cfg.asr.apiKey), missing: missing(cfg), ready: Boolean(agent), ...extra })
  updateTray()
}

/** (Re)start the session; the conversation carries over. Runs one at a time. */
function restartAgent() {
  clearTimeout(reconnect)
  queue = queue.then(async () => {
    const old = agent
    agent = undefined
    closingAgent = old
    await old?.close().catch(() => {})
    closingAgent = undefined
    const chatCtx = old?.history() // after closing, so a reply cut off by the restart is in it
    const cfg = effectiveConfig()
    if (missing(cfg).length) return status()
    if (mode === 'call' && !cfg.asr.apiKey) mode = 'ptt'
    status({ starting: true })
    agent = await createAgent({ ...cfg, mode, chatCtx }, send, (reason) => {
      send('agent:error', `对话断开了，正在重新连接（${reason}）`)
      reconnect = setTimeout(restartAgent, 2000)
    })
    status()
  }).catch((error) => status({ error: error.message }))
  return queue
}

function setMode(next) {
  if (next === mode) return
  mode = next
  restartAgent()
}

const toInt16 = (data) => (data instanceof Int16Array ? data : new Int16Array(data.buffer, data.byteOffset, data.byteLength >> 1))

ipcMain.on('ready', () => { (agent ?? closingAgent)?.rendererReset(); status() })
ipcMain.on('mic', (_e, pcm) => agent?.mic(toInt16(pcm)))
ipcMain.on('ptt', (_e, down) => agent?.ptt(Boolean(down)))
ipcMain.on('say', (_e, text) => { if (typeof text === 'string' && text.trim()) agent?.say(text.trim()) })
ipcMain.on('typing', () => agent?.prewarm())
ipcMain.on('played', (_e, ev) => (agent ?? closingAgent)?.played(ev))
ipcMain.on('spoken', (_e, ev) => agent?.spoken(ev ?? {}))
ipcMain.on('mode', (_e, next) => setMode(next === 'call' ? 'call' : 'ptt'))
ipcMain.on('open-settings', () => openSettings())
ipcMain.handle('mic-access', async () => (process.platform !== 'darwin' || systemPreferences.askForMediaAccess('microphone')))

// window dragging and click-through on transparent pixels (from companion-desk)
let dragFrom
ipcMain.on('drag-start', () => { dragFrom = win?.getBounds() })
ipcMain.on('drag', (_e, dx, dy) => {
  if (win && dragFrom && Number.isFinite(dx) && Number.isFinite(dy)) win.setPosition(Math.round(dragFrom.x + dx), Math.round(dragFrom.y + dy), false)
})
ipcMain.on('pass', (_e, on) => win?.setIgnoreMouseEvents(Boolean(on), { forward: true }))

// settings window: keys go in, never come back out
ipcMain.handle('settings:get', () => {
  const hasKey = Object.fromEntries(Object.keys(stored.keys).map((k) => [k, true]))
  const { aniwaffle, llm, asr, persona } = stored
  return { aniwaffle, llm, asr, persona, hasKey, envAniwaffle: Boolean(process.env.ANIWAFFLE_API_KEY), llmProviders: LLM_PROVIDERS, asrProviders: ASR_PROVIDERS, waffleModels: WAFFLE_MODELS, defaultPersona: DEFAULT_PERSONA }
})

ipcMain.handle('settings:save', async (_e, next) => {
  if (!safeStorage.isEncryptionAvailable()) return { error: '系统钥匙串不可用，无法安全保存 key' }
  if (next.aniwaffle?.baseUrl && !AW_SERVERS.includes(next.aniwaffle.baseUrl)) return { error: '不认识的 Aniwaffle 服务器' }
  stored.aniwaffle = { ...stored.aniwaffle, ...pick(next.aniwaffle, ['baseUrl', 'voiceId', 'model']) }
  stored.llm = { ...stored.llm, ...pick(next.llm, ['provider', 'model', 'baseURL']) }
  stored.asr = { ...stored.asr, ...pick(next.asr, ['provider', 'language']) }
  const persona = String(next.persona ?? '').trim()
  stored.persona = persona === DEFAULT_PERSONA ? '' : persona
  for (const [name, value] of Object.entries(next.keys ?? {})) {
    if (value === null) setKey(name, '')
    else if (typeof value === 'string' && value.trim()) setKey(name, value.trim())
  }
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true })
  fs.writeFileSync(settingsFile(), JSON.stringify(stored, null, 2), { mode: 0o600 })
  await restartAgent()
  const cfg = effectiveConfig()
  return { ok: true, missing: missing(cfg), ready: Boolean(agent) }
})

ipcMain.handle('voices:list', async (_e, { baseUrl, apiKey }) => {
  try {
    if (!AW_SERVERS.includes(baseUrl)) throw new Error('不认识的 Aniwaffle 服务器')
    const running = effectiveConfig().aniwaffle
    const envKey = !apiKey && !getKey('aniwaffle') // development: the env key goes with ANIWAFFLE_URL
    return { voices: await listVoices({ baseUrl: envKey ? running.baseUrl : baseUrl, apiKey: apiKey || running.apiKey }) }
  } catch (error) {
    return { error: error.message }
  }
})

const AW_SERVERS = ['https://aniwaffle.com', 'https://jp.aniwaffle.com']
const pick = (obj = {}, keys) => Object.fromEntries(keys.filter((k) => typeof obj[k] === 'string').map((k) => [k, obj[k]]))

// ---------- windows and tray ----------

function createCharacter() {
  const area = screen.getPrimaryDisplay().workArea
  const [width, height] = [340, 600]
  win = new BrowserWindow({
    width, height, x: area.x + area.width - width - 24, y: area.y + area.height - height,
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false,
    maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, acceptFirstMouse: true,
    alwaysOnTop: true, title: 'Lumi', show: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  })
  win.setAlwaysOnTop(true, 'floating')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.once('ready-to-show', () => win.showInactive())
  win.on('closed', () => { win = undefined })
  win.loadURL(page('character'))
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) return settingsWin.focus()
  settingsWin = new BrowserWindow({
    width: 560, height: 760, minWidth: 480, minHeight: 520, title: 'Lumi 设置', show: false,
    backgroundColor: '#f7f9ff',
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  })
  settingsWin.removeMenu()
  settingsWin.once('ready-to-show', () => settingsWin.show())
  settingsWin.loadURL(page('settings'))
}

// ---------- updates (installed builds only; updater.cjs, from waffle-vtuber, owns checking and downloading) ----------
// The tray menu shows the version and update state at the top. A downloaded update installs on 「重启以更新」 (greyed
// out during a call) or when the app quits. DESKTOP_CHARACTER_UPDATE_FEED_URL overrides the feed built into the app
// (package.json build.publish), for testing an installed copy against a local feed.

let updater
function startUpdater() {
  updater = createUpdater({
    autoUpdater: electronUpdater.autoUpdater, enabled: app.isPackaged, feedUrl: process.env.DESKTOP_CHARACTER_UPDATE_FEED_URL || undefined,
    autoInstallOnAppQuit: true, isLive: () => mode === 'call', onLog: (m) => console.info('update: ' + m),
    onStatus: (s) => {
      tray?.setToolTip(s.state === 'ready' ? `Lumi · ${s.version} 已下载，重启即可更新` : 'Lumi')
      updateTray()
    },
  })
  updater.start()
}

function updateItems() {
  if (!updater) return []
  const s = updater.status
  const line = {
    checking: '正在检查更新…', available: `发现 ${s.version}`,
    downloading: `正在下载 ${s.version}` + (s.progress == null ? '…' : `（${Math.round(s.progress * 100)}%）`),
    ready: s.detail ? '重启没有成功，请再试一次' : `${s.version} 已下载`, current: '已是最新',
    error: s.version ? `${s.version} 下载失败，稍后自动重试` : '检查更新失败',
    unsupported: app.isPackaged ? '这份安装不能自动更新' : '开发版不自动更新',
  }[s.state]
  return [
    ...(s.state === 'ready' ? [{ label: `重启以更新到 ${s.version}` + (mode === 'call' ? '（挂断后可用）' : ''), enabled: s.canInstallNow, click: () => updater.installNow() }] : []),
    { label: `版本 ${app.getVersion()}` + (line ? ` · ${line}` : ''), enabled: false },
    ...(['idle', 'current', 'error'].includes(s.state) ? [{ label: '检查更新', click: checkNow }] : []),
    { type: 'separator' },
  ]
}

// A check the user asked for answers in a dialog; background checks stay silent.
async function checkNow() {
  const s = await updater.check('interactive')
  const found = ['发现新版本 ' + s.version, '正在后台下载。下好后在菜单栏 Lumi 的菜单里选「重启以更新」。']
  const say = { current: ['已经是最新版本', '当前版本 ' + app.getVersion() + '。'], error: ['检查更新失败', '请检查网络，稍后再试。'], available: found, downloading: found }[s.state]
  if (say) dialog.showMessageBox({ type: 'info', message: say[0], detail: say[1], buttons: ['好'] })
}

function updateTray() {
  if (!tray) return
  const visible = win?.isVisible()
  tray.setContextMenu(Menu.buildFromTemplate([
    ...updateItems(),
    { label: visible ? '隐藏 Lumi' : '显示 Lumi', click: () => (visible ? win?.hide() : win ? win.showInactive() : createCharacter()) },
    { type: 'separator' },
    { label: shortcutOk ? '按住说话（在别的 App 里按 ⌥⇧空格 开始，再按一下发送）' : '按住说话（⌥⇧空格 被别的 App 占用了）', type: 'radio', checked: mode === 'ptt', click: () => setMode('ptt') },
    { label: '通话（免提，随时打断）', type: 'radio', checked: mode === 'call', enabled: Boolean(effectiveConfig().asr.apiKey), click: () => setMode('call') },
    { type: 'separator' },
    { label: '设置…', click: openSettings },
    { label: '退出', role: 'quit' },
  ]))
}

app.whenReady().then(() => {
  protocol.handle('aniwaffle', (req) => {
    const file = path.normalize(path.join(root, decodeURIComponent(new URL(req.url).pathname)))
    if (!file.startsWith(root + path.sep)) return new Response('not found', { status: 404 })
    return net.fetch(pathToFileURL(file).href)
  })
  loadSettings()
  if (process.platform === 'darwin') app.dock.hide()
  tray = new Tray(nativeImage.createFromPath(path.join(root, 'assets/lumi/tray.png')))
  tray.setToolTip('Lumi')
  createCharacter()
  win.on('show', updateTray)
  win.on('hide', updateTray)
  restartAgent()
  startUpdater()
  shortcutOk = globalShortcut.register(SHORTCUT, () => {
    if (!win) return
    if (!win.isVisible()) win.showInactive()
    win.webContents.send('ptt:toggle')
  })
  updateTray()
})
app.on('will-quit', () => globalShortcut.unregisterAll())

app.on('second-instance', () => win?.showInactive())
app.on('window-all-closed', () => {}) // keep running in the tray
app.on('before-quit', () => { agent?.close().catch(() => {}) })
