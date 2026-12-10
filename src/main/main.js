import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, protocol, screen, systemPreferences, Tray } from 'electron'
import electronUpdater from 'electron-updater'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ASR_PROVIDERS, createAgent, DEFAULT_PERSONA, listVoices, LLM_PROVIDERS, WAFFLE_MODELS } from './agent.js'
import { createUpdater } from './updater.cjs'
import { pickLanguage, STRINGS, translator } from '../shared/i18n.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const preload = path.join(root, 'src/preload.cjs')
const page = (name) => `aniwaffle://app/src/renderer/${name}.html`

// The pages load as aniwaffle://app/… so they are a secure context (microphone, AudioWorklet) and can fetch their assets.
protocol.registerSchemesAsPrivileged([{ scheme: 'aniwaffle', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
if (!app.requestSingleInstanceLock()) app.quit()

// ---------- settings: one JSON file in the app's data folder, only the user can read it (keys included) ----------

const DEFAULTS = {
  aniwaffle: { baseUrl: 'https://aniwaffle.com', voiceId: 'builtin_voice_051', model: 'waffle:0.1-flash-preview' },
  llm: { provider: 'openai', model: '', baseURL: '' },
  asr: { provider: 'soniox', language: '' },
  persona: '', // empty = DEFAULT_PERSONA, so a new default reaches everyone who never edited it
}
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json')
let stored = { ...structuredClone(DEFAULTS), apiKeys: {} }

function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
    for (const k of ['aniwaffle', 'llm', 'asr']) stored[k] = { ...DEFAULTS[k], ...saved[k] }
    stored.persona = saved.persona || ''
    stored.apiKeys = saved.apiKeys ?? {} // `keys` was the keychain-encrypted form: those are asked for again
    stored.language = saved.language
  } catch {}
  setLanguage(pickLanguage(stored.language, app.getPreferredSystemLanguages()[0])) // the first time: the Mac's own language
}

function writeSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true })
  fs.writeFileSync(settingsFile(), JSON.stringify(stored, null, 2), { mode: 0o600 })
  fs.chmodSync(settingsFile(), 0o600) // it holds the keys: also when the file was already there
}

// The app's language (Settings: EN | 日本語). Lumi's own language is her persona's business, not this.
let lang = 'en'
let tr = translator(lang)
const t = (key, vars) => tr(key, vars)
function setLanguage(next) {
  lang = next
  tr = translator(lang)
}

const keyName = (kind, provider) => (kind === 'aniwaffle' ? 'aniwaffle' : `${kind}:${provider}`)
const getKey = (name) => stored.apiKeys[name] ?? ''
function setKey(name, value) {
  if (value) stored.apiKeys[name] = value
  else delete stored.apiKeys[name]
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
  if (!cfg.aniwaffle.apiKey) out.push('missing.awKey') // keys of i18n.js: the windows show them in their language
  if (!cfg.llm.apiKey && !LLM_PROVIDERS[cfg.llm.provider]?.noKey) out.push('missing.llmKey')
  if (!cfg.llm.model && !LLM_PROVIDERS[cfg.llm.provider]?.model) out.push('missing.llmModel')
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
let startError // why the last start failed: every status carries it, so a language switch or a reload redraws it
const send = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload) }

function status(extra = {}) {
  const cfg = effectiveConfig()
  send('status', { mode, lang, hasAsr: Boolean(cfg.asr.apiKey), missing: missing(cfg), ready: Boolean(agent), error: startError, ...extra })
  updateTray()
}

/** (Re)start the session; the conversation carries over. Runs one at a time. */
function restartAgent() {
  clearTimeout(reconnect)
  queue = queue.then(async () => {
    startError = undefined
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
    agent = await createAgent({ ...cfg, mode, chatCtx, t }, send, (reason) => {
      send('agent:error', t('lost', { reason }))
      reconnect = setTimeout(restartAgent, 2000)
    })
    status()
  }).catch((error) => {
    startError = error.message
    status()
  })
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
  const hasKey = Object.fromEntries(Object.keys(stored.apiKeys).map((k) => [k, true]))
  const { aniwaffle, llm, asr, persona } = stored
  return { language: lang, aniwaffle, llm, asr, persona, hasKey, envAniwaffle: Boolean(process.env.ANIWAFFLE_API_KEY), llmProviders: LLM_PROVIDERS, asrProviders: ASR_PROVIDERS, waffleModels: WAFFLE_MODELS, defaultPersona: DEFAULT_PERSONA }
})

ipcMain.handle('settings:save', async (_e, next) => {
  if (next.aniwaffle?.baseUrl && !AW_SERVERS.includes(next.aniwaffle.baseUrl)) return { error: t('error.unknownServer') }
  stored.aniwaffle = { ...stored.aniwaffle, ...pick(next.aniwaffle, ['baseUrl', 'voiceId', 'model']) }
  stored.llm = { ...stored.llm, ...pick(next.llm, ['provider', 'model', 'baseURL']) }
  stored.asr = { ...stored.asr, ...pick(next.asr, ['provider', 'language']) }
  const persona = String(next.persona ?? '').trim()
  stored.persona = persona === DEFAULT_PERSONA ? '' : persona
  for (const [name, value] of Object.entries(next.keys ?? {})) {
    if (value === null) setKey(name, '')
    else if (typeof value === 'string' && value.trim()) setKey(name, value.trim())
  }
  writeSettings()
  await restartAgent()
  const cfg = effectiveConfig()
  return { ok: true, missing: missing(cfg), ready: Boolean(agent) }
})

ipcMain.handle('voices:list', async (_e, { baseUrl, apiKey }) => {
  try {
    if (!AW_SERVERS.includes(baseUrl)) throw Object.assign(new Error('Unknown Aniwaffle server'), { key: 'error.unknownServer' })
    const running = effectiveConfig().aniwaffle
    const envKey = !apiKey && !getKey('aniwaffle') // development: the env key goes with ANIWAFFLE_URL
    return { voices: await listVoices({ baseUrl: envKey ? running.baseUrl : baseUrl, apiKey: apiKey || running.apiKey }) }
  } catch (error) {
    return { error: error.key ? t(error.key) : error.message, errorKey: error.key } // the page redraws a key on a language switch
  }
})

// Switched in Settings; takes effect at once everywhere (this window re-renders itself).
ipcMain.handle('language:set', (_e, next) => {
  if (!Object.hasOwn(STRINGS, next)) return
  setLanguage(next)
  status() // the character window and the menu bar menu
  stored.language = next
  writeSettings()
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
    width: 560, height: 760, minWidth: 480, minHeight: 520, title: t('settings.window'), show: false,
    backgroundColor: '#f7f9ff',
    // No system title bar: the page draws its own (#titlebar, 52 px), with the window buttons inside it.
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 20, y: 20 } }
      : { titleBarOverlay: { color: '#f7f9ff', symbolColor: '#2b3150', height: 52 } }),
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  })
  settingsWin.removeMenu()
  settingsWin.once('ready-to-show', () => settingsWin.show())
  settingsWin.loadURL(page('settings'))
}

// ---------- updates (installed builds only; updater.cjs, from waffle-vtuber, owns checking and downloading) ----------
// The tray menu shows the version and update state at the top. A downloaded update installs on "Restart to Update" (greyed
// out during a call) or when the app quits. DESKTOP_CHARACTER_UPDATE_FEED_URL overrides the feed built into the app
// (package.json build.publish), for testing an installed copy against a local feed.

let updater
function startUpdater() {
  updater = createUpdater({
    autoUpdater: electronUpdater.autoUpdater, enabled: app.isPackaged, feedUrl: process.env.DESKTOP_CHARACTER_UPDATE_FEED_URL || undefined,
    autoInstallOnAppQuit: true, isLive: () => mode === 'call', onLog: (m) => console.info('update: ' + m),
    onStatus: () => updateTray(),
  })
  updater.start()
}

function updateItems() {
  if (!updater) return []
  const s = updater.status
  const version = s.version
  const line = {
    checking: t('update.checking'), available: t('update.available', { version }),
    downloading: s.progress == null ? t('update.downloading', { version }) : t('update.downloadingPct', { version, pct: Math.round(s.progress * 100) }),
    ready: s.detail ? t('update.retry') : t('update.ready', { version }), current: t('update.current'),
    error: version ? t('update.downloadFailed', { version }) : t('update.checkFailed'),
    unsupported: app.isPackaged ? t('update.unsupported') : t('update.dev'),
  }[s.state]
  const restart = t('tray.restart', { version })
  return [
    ...(s.state === 'ready' ? [{ label: mode === 'call' ? t('tray.afterCall', { label: restart }) : restart, enabled: s.canInstallNow, click: () => updater.installNow() }] : []),
    { label: t('tray.version', { version: app.getVersion() }) + (line ? ` · ${line}` : ''), enabled: false },
    ...(['idle', 'current', 'error'].includes(s.state) ? [{ label: t('tray.check'), click: checkNow }] : []),
    { type: 'separator' },
  ]
}

// A check the user asked for answers in a dialog; background checks stay silent.
async function checkNow() {
  const s = await updater.check('interactive')
  const found = [t('dialog.found', { version: s.version }), t('dialog.foundDetail')]
  const say = {
    current: [t('dialog.current'), t('dialog.currentDetail', { version: app.getVersion() })],
    error: [t('dialog.error'), t('dialog.errorDetail')],
    available: found, downloading: found,
  }[s.state]
  if (say) dialog.showMessageBox({ type: 'info', message: say[0], detail: say[1], buttons: [t('ok')] })
}

function updateTray() {
  if (!tray) return
  const ready = updater?.status.state === 'ready'
  tray.setToolTip(ready ? t('tray.tipReady', { version: updater.status.version }) : 'Lumi')
  const visible = win?.isVisible()
  tray.setContextMenu(Menu.buildFromTemplate([
    ...updateItems(),
    { label: visible ? t('tray.hide') : t('tray.show'), click: () => (visible ? win?.hide() : win ? win.showInactive() : createCharacter()) },
    { type: 'separator' },
    { label: shortcutOk ? t('tray.ptt') : t('tray.pttTaken'), type: 'radio', checked: mode === 'ptt', click: () => setMode('ptt') },
    { label: t('tray.call'), type: 'radio', checked: mode === 'call', enabled: Boolean(effectiveConfig().asr.apiKey), click: () => setMode('call') },
    { type: 'separator' },
    { label: t('tray.settings'), click: openSettings },
    { label: t('tray.quit'), role: 'quit' },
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
