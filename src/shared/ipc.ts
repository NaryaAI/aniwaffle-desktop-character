// What the main process and the pages say to each other. src/preload.cts lets exactly these channels through; the main
// process still checks everything a page sends, since a page is not trusted with more than its own window.
import type { Lang } from './i18n.ts'

export type Mode = 'ptt' | 'call'

export interface AniwaffleSettings { baseUrl: string; voiceId: string; model: string }
export interface LlmSettings { provider: string; model: string; baseURL: string }
export interface AsrSettings {
  provider: string
  language: string
  /** a local OpenAI-compatible server and its model: only set by editing settings.json */
  baseURL?: string
  model?: string
}

export interface LlmProvider { name: string; model: string; baseURL?: string; noKey?: boolean; ownUrl?: boolean }
export interface Voice { id: string; name: string }
export interface CharacterInfo {
  id: string
  name: string
  defaultVoiceId: string
  defaultPersona: string
  hasClips: boolean
}

export interface Status {
  mode: Mode
  lang: Lang
  character: string
  characterName: string
  hasAsr: boolean
  /** i18n keys of what Settings still needs */
  missing: string[]
  ready: boolean
  /** why the last start failed */
  error?: string
  starting?: boolean
}

/** Settings as the Settings window sees them: whether a key is saved, never the key. */
export interface SettingsView {
  language: Lang
  character: string
  characters: CharacterInfo[]
  aniwaffle: AniwaffleSettings
  llm: LlmSettings
  asr: AsrSettings
  persona: string
  hasKey: Record<string, boolean>
  envAniwaffle: boolean
  llmProviders: Record<string, LlmProvider>
  asrProviders: Record<string, { name: string }>
  waffleModels: Record<string, string>
  defaultPersona: string
}

export interface SettingsSave {
  character?: string
  aniwaffle: Partial<AniwaffleSettings>
  llm: LlmSettings
  asr: AsrSettings
  persona: string
  /** new keys by name (aniwaffle, llm:<provider>, asr:<provider>); null removes one */
  keys: Record<string, string | null>
}

/** main → page */
export interface ToPage {
  status: Status
  'audio:frame': { seg: number; channels: number; pcm: Int16Array }
  'audio:flush': { seg: number }
  'audio:clear': undefined
  'audio:pause': undefined
  'audio:resume': undefined
  'agent:text': string
  'agent:flush': undefined
  'agent:state': string
  'agent:error': string
  'user:state': string
  'user:text': { text: string; final: boolean }
  'ptt:toggle': undefined
}

/** page → main, fire and forget: the arguments */
export interface FromPage {
  ready: []
  mic: [pcm: Int16Array]
  ptt: [down: boolean]
  say: [text: string]
  typing: []
  /** how much of a voice segment played, and whether it was stopped early */
  played: [{ seg: number; ms: number; interrupted: boolean }]
  /** the words she has said so far, or end: her reply is over (for Soniox's echo filter) */
  spoken: [{ text?: string; end?: boolean }]
  mode: [mode: Mode]
  'open-settings': []
  'drag-start': []
  drag: [dx: number, dy: number]
  pass: [on: boolean]
  /** from Settings: ask, then quit the whole app */
  quit: []
}

/** page → main → page */
export interface Invoke {
  'mic-access': { args: []; result: boolean }
  'settings:get': { args: []; result: SettingsView }
  'settings:save': { args: [next: SettingsSave]; result: { error: string } | { ok: true; missing: string[]; ready: boolean } }
  'voices:list': { args: [{ baseUrl: string; apiKey: string }]; result: { voices: Voice[] } | { error: string; errorKey?: string } }
  'language:set': { args: [lang: Lang]; result: void }
}

/** window.api, from src/preload.cts */
export interface Api {
  send<C extends keyof FromPage>(channel: C, ...args: FromPage[C]): void
  invoke<C extends keyof Invoke>(channel: C, ...args: Invoke[C]['args']): Promise<Invoke[C]['result']>
  on<C extends keyof ToPage>(channel: C, fn: (payload: ToPage[C]) => void): void
}

/** The arguments of a main → page send: none when the channel carries no payload. */
export type ToPageArgs<C extends keyof ToPage> = ToPage[C] extends undefined ? [] : [payload: ToPage[C]]
export type SendToPage = <C extends keyof ToPage>(channel: C, ...args: ToPageArgs<C>) => void
