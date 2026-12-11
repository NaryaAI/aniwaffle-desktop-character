import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, protocol, screen, systemPreferences, Tray } from 'electron'
import electronUpdater from 'electron-updater'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { pickLanguage, STRINGS, translator, type Lang, type Translate } from '../shared/i18n.ts'
import type { AniwaffleSettings, AsrSettings, FromPage, Invoke, LlmSettings, Mode, SendToPage, Status } from '../shared/ipc.ts'
import { ASR_PROVIDERS, createAgent, DEFAULT_PERSONA, listVoices, LLM_PROVIDERS, WAFFLE_MODELS, type AgentConfig } from './agent.ts'
import { findCharacter, listCharacters } from './characters.ts'
import { createUpdater } from './updater.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const preload = path.join(root, 'dist/preload.cjs')
const page = (name: string, query = '') => `aniwaffle://app/dist/renderer/${name}.html${query}`

// The pages load as aniwaffle://app/… so they are a secure context (microphone, AudioWorklet) and can fetch their assets.
protocol.registerSchemesAsPrivileged([{ scheme: 'aniwaffle', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
if (!app.requestSingleInstanceLock()) app.quit()

// ---------- settings: one JSON file in the app's data folder, only the user can read it (keys included) ----------

interface Settings {
  character: string
  aniwaffle: AniwaffleSettings
  llm: LlmSettings
  asr: AsrSettings
  persona: string
  /** by keyName() */
  apiKeys: Record<string, string>
  language?: string
}
const DEFAULTS: Omit<Settings, 'apiKeys'> = {
  character: 'lumi',
  aniwaffle: { baseUrl: 'https://aniwaffle.com', voiceId: 'builtin_voice_051', model: 'waffle:0.1-flash-preview' },
  llm: { provider: 'openai', model: '', baseURL: '' },
  asr: { provider: 'soniox', language: '' },
  persona: '', // empty = active character's defaultPersona, so a new default reaches everyone who never edited it
}
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json')
const legacySettingsFile = () => path.join(path.dirname(app.getPath('userData')), 'Lumi', 'settings.json')
const stored: Settings = { ...structuredClone(DEFAULTS), apiKeys: {} }

const characters = () => listCharacters(root)
const activeCharacter = () => findCharacter(characters(), stored.character, DEFAULT_PERSONA)
const characterAsset = (id: string, file: string) => path.join(root, 'assets', 'characters', id, file)
function trayIcon(id: string) {
  const preferred = characterAsset(id, process.platform === 'win32' ? 'avatar.png' : 'tray.png')
  const fallback = characterAsset(id, 'avatar.png')
  return nativeImage.createFromPath(fs.existsSync(preferred) ? preferred : fallback)
}

function loadSettings() {
  try {
    const file = fs.existsSync(settingsFile()) ? settingsFile() : legacySettingsFile()
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    stored.character = typeof saved.character === 'string' ? saved.character : DEFAULTS.character
    stored.aniwaffle = { ...DEFAULTS.aniwaffle, ...saved.aniwaffle }
    stored.llm = { ...DEFAULTS.llm, ...saved.llm }
    if (!(stored.llm.provider in LLM_PROVIDERS)) stored.llm = { ...DEFAULTS.llm }
    stored.asr = { ...DEFAULTS.asr, ...saved.asr }
    stored.persona = saved.persona || ''
    stored.apiKeys = saved.apiKeys ?? {} // `keys` was the keychain-encrypted form: those are asked for again
    stored.language = saved.language
  } catch {}
  stored.character = activeCharacter().id
  setLanguage(pickLanguage(stored.language, app.getPreferredSystemLanguages()[0])) // the first time: the system's own language
}

function writeSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true })
  fs.writeFileSync(settingsFile(), JSON.stringify(stored, null, 2), { mode: 0o600 })
  if (process.platform !== 'win32') fs.chmodSync(settingsFile(), 0o600) // it holds the keys: also when the file was already there
}

// The app's language (Settings: EN | 日本語). Lumi's own language is her persona's business, not this.
let lang: Lang = 'en'
let tr = translator(lang)
const t: Translate = (key, vars) => tr(key, vars)
function setLanguage(next: Lang) {
  lang = next
  tr = translator(lang)
}

const keyName = (kind: 'aniwaffle' | 'llm' | 'asr', provider = '') => (kind === 'aniwaffle' ? 'aniwaffle' : `${kind}:${provider}`)
const getKey = (name: string) => stored.apiKeys[name] ?? ''
function setKey(name: string, value: string) {
  if (value) stored.apiKeys[name] = value
  else delete stored.apiKeys[name]
}

/** What the session runs with: saved settings, then env vars for development (ANIWAFFLE_API_KEY, DESKTOP_CHARACTER_LLM_*). */
function effectiveConfig(): AgentConfig {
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
    persona: stored.persona || activeCharacter().defaultPersona,
  }
}

function missing(cfg: AgentConfig) {
  const out: string[] = []
  if (!cfg.aniwaffle.apiKey) out.push('missing.awKey') // keys of i18n.ts: the windows show them in their language
  if (!cfg.llm.apiKey && !LLM_PROVIDERS[cfg.llm.provider]?.noKey) out.push('missing.llmKey')
  if (!cfg.llm.model && !LLM_PROVIDERS[cfg.llm.provider]?.model) out.push('missing.llmModel')
  return out
}

// ---------- the agent ----------

type Agent = Awaited<ReturnType<typeof createAgent>>
let win: BrowserWindow | undefined
let settingsWin: BrowserWindow | undefined
let tray: Tray | undefined
let agent: Agent | undefined
let closingAgent: Agent | undefined // the window's playback reports still go to it while it closes
let reconnect: NodeJS.Timeout | undefined
let mode: Mode = 'ptt'
// From any app: press once to start talking, again to send. Electron's global shortcuts only see the press,
// so holding to talk would need a keyboard hook and macOS's Input Monitoring permission.
const SHORTCUT = 'Alt+Shift+Space'
let queue = Promise.resolve()
let startError: string | undefined // why the last start failed: every status carries it, so a language switch or a reload redraws it
const send: SendToPage = (channel, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args) }

function status(extra: Partial<Status> = {}) {
  const cfg = effectiveConfig()
  const char = activeCharacter()
  send('status', { mode, lang, character: char.id, characterName: char.name, hasAsr: Boolean(cfg.asr.apiKey), missing: missing(cfg), ready: Boolean(agent), error: startError, ...extra })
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
    startError = (error as Error).message
    status()
  })
  return queue
}

function setMode(next: Mode) {
  if (next === mode) return
  mode = next
  restartAgent()
}

// What the pages send (src/shared/ipc.ts). It comes from a page, so it arrives as unknown and is checked here.
const on = (channel: keyof FromPage, fn: (...args: unknown[]) => void) => ipcMain.on(channel, (_e, ...args: unknown[]) => fn(...args))
const handle = <C extends keyof Invoke>(channel: C, fn: (...args: unknown[]) => Invoke[C]['result'] | Promise<Invoke[C]['result']>) =>
  ipcMain.handle(channel, (_e, ...args: unknown[]) => fn(...args))
const fields = (obj: unknown) => (typeof obj === 'object' && obj !== null ? obj : {}) as Record<string, unknown>
const isNumber = (n: unknown): n is number => Number.isFinite(n)

const toInt16 = (data: unknown) =>
  data instanceof Int16Array ? data : ArrayBuffer.isView(data) && data.byteOffset % 2 === 0 ? new Int16Array(data.buffer, data.byteOffset, data.byteLength >> 1) : undefined

on('ready', () => { (agent ?? closingAgent)?.rendererReset(); status() })
on('mic', (data) => { const pcm = toInt16(data); if (pcm) agent?.mic(pcm) })
on('ptt', (down) => agent?.ptt(Boolean(down)))
on('say', (text) => { if (typeof text === 'string' && text.trim()) agent?.say(text.trim()) })
on('typing', () => agent?.prewarm())
on('played', (ev) => {
  const { seg, ms, interrupted } = fields(ev)
  if (isNumber(seg) && isNumber(ms)) (agent ?? closingAgent)?.played({ seg, ms, interrupted: Boolean(interrupted) })
})
on('spoken', (ev) => {
  const { text, end } = fields(ev)
  agent?.spoken({ text: typeof text === 'string' ? text : '', end: Boolean(end) })
})
on('mode', (next) => setMode(next === 'call' ? 'call' : 'ptt'))
on('open-settings', () => openSettings())
on('quit', async () => {
  const ask: Electron.MessageBoxOptions = {
    type: 'question', message: t('quit.ask'), detail: t('quit.detail'), buttons: [t('quit.yes'), t('quit.no')], defaultId: 0, cancelId: 1,
  }
  const { response } = await (settingsWin && !settingsWin.isDestroyed() ? dialog.showMessageBox(settingsWin, ask) : dialog.showMessageBox(ask))
  if (response === 0) app.quit()
})
handle('mic-access', async () => (process.platform !== 'darwin' || systemPreferences.askForMediaAccess('microphone')))

// window dragging and click-through on transparent pixels
let dragFrom: Electron.Rectangle | undefined
on('drag-start', () => { dragFrom = win?.getBounds() })
on('drag', (dx, dy) => {
  if (win && dragFrom && isNumber(dx) && isNumber(dy)) {
    win.setBounds({ x: Math.round(dragFrom.x + dx), y: Math.round(dragFrom.y + dy), width: dragFrom.width, height: dragFrom.height }, false)
  }
})
on('pass', (through) => win?.setIgnoreMouseEvents(Boolean(through), { forward: true }))

// settings window: keys go in, never come back out
handle('settings:get', () => {
  const hasKey = Object.fromEntries(Object.keys(stored.apiKeys).map((k) => [k, true]))
  const chars = characters()
  const char = findCharacter(chars, stored.character, DEFAULT_PERSONA)
  const { aniwaffle, llm, asr, persona } = stored
  return { language: lang, character: char.id, characters: chars, aniwaffle, llm, asr, persona, hasKey, envAniwaffle: Boolean(process.env.ANIWAFFLE_API_KEY), llmProviders: LLM_PROVIDERS, asrProviders: ASR_PROVIDERS, waffleModels: WAFFLE_MODELS, defaultPersona: char.defaultPersona }
})

handle('settings:save', async (arg) => {
  const next = fields(arg)
  const baseUrl = fields(next.aniwaffle).baseUrl
  if (baseUrl && !isServer(baseUrl)) return { error: t('error.unknownServer') }
  const prevChar = stored.character
  const chars = characters()
  if (typeof next.character === 'string' && chars.some((c) => c.id === next.character)) {
    stored.character = next.character
  }
  const char = findCharacter(chars, stored.character, DEFAULT_PERSONA)
  stored.character = char.id
  stored.aniwaffle = { ...stored.aniwaffle, ...pick(next.aniwaffle, ['baseUrl', 'voiceId', 'model']) }
  stored.llm = { ...stored.llm, ...pick(next.llm, ['provider', 'model', 'baseURL']) }
  stored.asr = { ...stored.asr, ...pick(next.asr, ['provider', 'language']) }
  const persona = String(next.persona ?? '').trim()
  stored.persona = persona === char.defaultPersona ? '' : persona
  for (const [name, value] of Object.entries(fields(next.keys))) {
    if (value === null) setKey(name, '')
    else if (typeof value === 'string' && value.trim()) setKey(name, value.trim())
  }
  writeSettings()
  if (stored.character !== prevChar) {
    tray?.setImage(trayIcon(char.id))
    if (win && !win.isDestroyed()) win.loadURL(page('character', `?character=${encodeURIComponent(char.id)}`))
  }
  await restartAgent()
  const cfg = effectiveConfig()
  return { ok: true, missing: missing(cfg), ready: Boolean(agent) }
})

handle('voices:list', async (arg) => {
  const { baseUrl, apiKey } = fields(arg)
  try {
    if (!isServer(baseUrl)) throw Object.assign(new Error('Unknown Aniwaffle server'), { key: 'error.unknownServer' })
    const key = typeof apiKey === 'string' ? apiKey : ''
    const running = effectiveConfig().aniwaffle
    const envKey = !key && !getKey('aniwaffle') // development: the env key goes with ANIWAFFLE_URL
    return { voices: await listVoices({ baseUrl: envKey ? running.baseUrl : baseUrl, apiKey: key || running.apiKey }) }
  } catch (error) {
    const { message, key } = error as Error & { key?: string }
    return { error: key ? t(key) : message, errorKey: key } // the page redraws a key on a language switch
  }
})

// Switched in Settings; takes effect at once everywhere (this window re-renders itself).
handle('language:set', (next) => {
  if (typeof next !== 'string' || !Object.hasOwn(STRINGS, next)) return
  setLanguage(next as Lang)
  status() // the character window and the menu bar menu
  stored.language = next
  writeSettings()
})

const AW_SERVERS = ['https://aniwaffle.com', 'https://jp.aniwaffle.com']
const isServer = (url: unknown): url is string => AW_SERVERS.includes(url as string)
/** The string fields of `obj` named in `keys`. */
const pick = (obj: unknown, keys: string[]) => {
  const o = fields(obj)
  return Object.fromEntries(keys.filter((k) => typeof o[k] === 'string').map((k) => [k, o[k] as string]))
}

// ---------- windows and tray ----------

function createCharacter() {
  const area = screen.getPrimaryDisplay().workArea
  const [width, height] = [340, 600]
  win = new BrowserWindow({
    width, height, x: area.x + area.width - width - 24, y: area.y + area.height - height,
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false,
    maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, acceptFirstMouse: true,
    alwaysOnTop: true, title: 'Aniwaffle Desktop Character', show: false,
    // macOS keeps a window's top edge below the menu bar; the space above her is for the bubble, so that stopped her
    // head ~200 px short of the top (a drag up there flickered, then snapped back).
    enableLargerThanScreen: true,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  })
  win.setAlwaysOnTop(true, 'floating')
  // Also makes the app Dock-less (needed under `npm start`) and keeps her visible when the app is hidden (⌘H, Hide Others).
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.once('ready-to-show', () => win?.showInactive())
  win.on('closed', () => { win = undefined })
  win.loadURL(page('character', `?character=${encodeURIComponent(activeCharacter().id)}`))
  return win
}

// Lumi has no Dock icon (LSUIElement in package.json), so she can stay on top of full-screen apps: macOS only allows
// that for Dock-less apps. Settings shows one while it is open, so the app can be found and quit there even when macOS
// hides the menu bar icon beside the notch. The activation policy switches at once; app.dock.hide() is ignored for about
// a second after app.dock.show(), which left the icon behind when Settings closed quickly.
const showInDock = (shown: boolean) => {
  if (process.platform === 'darwin') app.setActivationPolicy(shown ? 'regular' : 'accessory')
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) return settingsWin.focus()
  showInDock(true)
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
  settingsWin.once('ready-to-show', () => settingsWin?.show())
  settingsWin.on('closed', () => showInDock(false))
  settingsWin.loadURL(page('settings'))
}

// ---------- updates (installed builds only; updater.ts owns checking and downloading) ----------
// Updates check and download in the background; a downloaded one installs when Lumi quits (the menu bar icon's tooltip
// says so). DESKTOP_CHARACTER_UPDATE_FEED_URL overrides the feed built into the app (package.json build.publish), for
// testing an installed copy against a local feed.

let updater: ReturnType<typeof createUpdater> | undefined
function startUpdater() {
  updater = createUpdater({
    autoUpdater: electronUpdater.autoUpdater, enabled: app.isPackaged, feedUrl: process.env.DESKTOP_CHARACTER_UPDATE_FEED_URL || undefined,
    autoInstallOnAppQuit: true, isLive: () => mode === 'call', onLog: (m) => console.info('update: ' + m),
    onStatus: () => updateTray(),
  })
  updater.start()
}

function updateTray() {
  if (!tray) return
  const ready = updater?.status.state === 'ready'
  tray.setToolTip(ready ? t('tray.tipReady', { version: updater?.status.version ?? '' }) : 'Aniwaffle Desktop Character')
  const visible = win?.isVisible()
  const name = activeCharacter().name
  // Just these three: calls start from her phone button; a downloaded update installs when the app quits.
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: visible ? t('tray.hide', { name }) : t('tray.show', { name }), click: () => (visible ? win?.hide() : showCharacter()) },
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
  // `npm start` runs Electron's own app: give it our Dock icon, as the packaged app has.
  if (!app.isPackaged) app.dock?.setIcon(path.join(root, 'build/icon.png'))
  loadSettings()
  tray = new Tray(trayIcon(activeCharacter().id))
  tray.setToolTip('Aniwaffle Desktop Character')
  if (process.platform === 'win32') tray.on('click', () => tray?.popUpContextMenu())
  const character = createCharacter()
  character.on('show', updateTray)
  character.on('hide', updateTray)
  if (missing(effectiveConfig()).length) openSettings() // first launch: setup first, with the Dock icon showing

  restartAgent()
  startUpdater()
  globalShortcut.register(SHORTCUT, () => {
    if (!win) return
    if (!win.isVisible()) win.showInactive()
    win.webContents.send('ptt:toggle')
  })
  updateTray()
})
app.on('will-quit', () => globalShortcut.unregisterAll())

const showCharacter = () => (win ? win.showInactive() : createCharacter())

// Opening Lumi again (Finder, Spotlight), or her Dock icon while Settings is open: bring her back and open Settings.
// The menu bar icon is not enough on its own: macOS hides menu bar icons that don't fit beside the notch, without
// telling the app.
function reopen() {
  if (!app.isReady()) return
  showCharacter()
  openSettings()
}
app.on('activate', reopen)
app.on('second-instance', reopen)
app.on('window-all-closed', () => {}) // keep running when Settings closes

app.on('before-quit', () => { agent?.close().catch(() => {}) })
