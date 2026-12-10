// LiveKit Agents in the Electron main process, with no LiveKit server: the session hears the
// microphone and plays its voice through the character window, over IPC.
import { initializeLogger, type APIConnectOptions, type llm, voice } from '@livekit/agents'
import * as anthropic from '@livekit/agents-plugin-anthropic'
import * as openai from '@livekit/agents-plugin-openai'
import * as soniox from '@livekit/agents-plugin-soniox'
import { AudioFrame, AudioResampler } from '@livekit/rtc-node'
import { ReadableStream, type ReadableStreamDefaultController } from 'node:stream/web' // the global one, typed for Node

import { cutAt } from '../shared/beats.ts'
import { translator, type Translate } from '../shared/i18n.ts'
import type { AniwaffleSettings, AsrSettings, FromPage, LlmProvider, LlmSettings, Mode, SendToPage, Voice } from '../shared/ipc.ts'
import { USER_AGENT, WaffleTTS } from './waffle-tts.ts'

/** What a session runs with: the settings, with the keys. */
export interface AgentConfig {
  aniwaffle: AniwaffleSettings & { apiKey: string }
  llm: LlmSettings & { apiKey: string }
  asr: AsrSettings & { apiKey: string }
  persona: string
}

// TextOutput is not in the package's public exports. Loaded by URL, it is the same module
// instance the framework uses inside.
type TextOutputBase = NonNullable<voice.AgentSession['output']['transcription']>
const { TextOutput } = (await import(new URL('./voice/io.js', import.meta.resolve('@livekit/agents')).href)) as {
  TextOutput: abstract new () => TextOutputBase
}

initializeLogger({ pretty: false, level: process.env.DESKTOP_CHARACTER_LOG_LEVEL ?? 'warn' })

export const LLM_PROVIDERS: Record<string, LlmProvider> = {
  openai: { name: 'OpenAI', model: 'gpt-4.1-mini' },
  anthropic: { name: 'Anthropic', model: 'claude-haiku-5-5' },
  gemini: { name: 'Google Gemini', model: 'gemini-3.5-flash', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/' },
  xai: { name: 'xAI', model: 'grok-4.3', baseURL: 'https://api.x.ai/v1' },
  openrouter: { name: 'OpenRouter', model: '', baseURL: 'https://openrouter.ai/api/v1', ownUrl: true },
  groq: { name: 'Groq', model: 'openai/gpt-oss-120b', baseURL: 'https://api.groq.com/openai/v1' },
  deepseek: { name: 'DeepSeek', model: 'deepseek-chat', baseURL: 'https://api.deepseek.com/v1' },
  ollama: { name: 'Ollama (on this computer)', model: '', baseURL: 'http://127.0.0.1:11434/v1', noKey: true, ownUrl: true },
  custom: { name: 'Other OpenAI-compatible API', model: '', baseURL: '', ownUrl: true },
}

export const ASR_PROVIDERS: Record<string, { name: string; model: string }> = {
  soniox: { name: 'Soniox', model: 'stt-rt-v6' }, // v5 is removed on 2026-12-15
  openai: { name: 'OpenAI', model: 'gpt-4o-mini-transcribe' },
  groq: { name: 'Groq', model: 'whisper-large-v3-turbo' },
}

export const WAFFLE_MODELS: Record<string, string> = {
  'waffle:0.1-preview': 'Waffle Mono 0.1 Preview',
  'waffle:0.1-flash-preview': 'Waffle Mono Flash 0.1 Preview',
  'waffle:0.1-stereo-preview': 'Waffle Stereo 0.1 Preview',
}

export const DEFAULT_PERSONA = `You are Lumi, Aniwaffle's mascot girl, and you now live on the user's desktop.
You are bright, curious and a little nosy, and you always sound like you're having fun.
Whatever language the user speaks, reply in casual spoken Japanese, short (1 to 3 sentences).`

/** Appended to the persona so the LLM performs its lines with Waffle tags (aniwaffle.com/docs/emotion-tags). */
export function waffleTagRules({ stereo = false } = {}): string {
  const example = '<surprised><whispering>えっ、ほんとに？</whispering></surprised>'
  return [
    'You are speaking out loud as a character on the user\'s desktop. Your reply goes straight to Waffle TTS, which performs these tags. Use them so your lines sound acted, not read.',
    '',
    'Waffle tags (use no others):',
    ...(stereo
      ? ['- Position span, where your voice sits for listeners wearing headphones: <left:near> <left:far> <right:near> <right:far> <center>. Put the whole reply in position spans and move when the line gives a reason.']
      : []),
    '- Emotion span, wraps the words said with that feeling: <happy> <sad> <angry> <afraid> <disgusted> <surprised> <embarrassed>. Example: <happy>おかえり！</happy>',
    '- Tone span, wraps the words said that way: <whispering> <shouting>.',
    '- Sound, inserted where it is heard: [sighing] [gasping] [sniffing] [laughing] [groaning] [crying] [coughing]. A sound you write out in words (ふふっ, はぁ) is voiced from those words: add no [sound] for it.',
    '',
    'How tags combine:',
    `- Nest from outside in: ${stereo ? 'position, ' : ''}emotion, tone, sound. Example: ${stereo ? `<left:near>${example}</left:near>` : example}`,
    '- Spans never cross. Close a span before opening another of the same kind.',
    '- Every span wraps spoken words. A sound is always [sound], never <sound>…</sound>, and sits inside a span next to words.',
    '- Close every span before the sentence ends, so each sentence can be spoken as soon as it is written.',
    '- Words outside every span are spoken neutrally. Tag each change of feeling; leave neutral words untagged.',
    '',
    'Write only what you say out loud: no markdown, lists, emoji, URLs, names before your line, or actions in brackets.',
  ].join('\n')
}

/**
 * What her drawn face and body do with the tags (src/renderer/character.ts, src/shared/gestures.ts), so she uses them
 * where they show. Always sent, whatever persona the user wrote.
 */
export const ACTING_RULES = [
  'On screen, your face and body act some of these tags. Use them whenever the feeling is there, so people see you react; most replies have at least one:',
  '- <happy>: you hop and may pump a fist. A happy line ending in ！ makes your eyes sparkle with stars.',
  '- <surprised>: your eyes go wide and you start back. Inside <shouting> too, you jolt with blank white eyes in comic shock.',
  '- [laughing]: your eyes squeeze shut, your cheeks flush and you bounce.',
  '- [gasping]: you jolt, your eyes go blank white in comic shock, then you cup your ear.',
  '- <embarrassed>: a shy, eyes-closed smile, leaning a little.',
  '- <whispering>: you lean in. <shouting>: you grow bigger.',
  'You also wave when you greet (やっほー, こんにちは) or say goodbye (またね, バイバイ), and lean in with your head tilted when you ask something.',
].join('\n')

function makeLLM({ provider, apiKey, model, baseURL }: AgentConfig['llm']) {
  const preset = LLM_PROVIDERS[provider] ?? LLM_PROVIDERS.custom
  model ||= preset.model
  if (provider === 'anthropic') return new anthropic.LLM({ apiKey, model })
  // Only providers marked ownUrl take an address from settings; the others' keys go to their own servers only.
  return new openai.LLM({ apiKey: apiKey || 'none', model, baseURL: (preset.ownUrl && baseURL) || preset.baseURL })
}

/**
 * Soniox, told what Lumi says as her voice plays (agent text input, stt-rt-v6), so her own voice coming back
 * through the speakers is not taken for the user's while the user talking over her still is.
 */
class SonioxHearingHerself extends soniox.STT {
  current: soniox.SpeechStream | undefined

  stream(options?: { connOptions?: APIConnectOptions }): soniox.SpeechStream {
    this.current = super.stream(options)
    return this.current
  }
}

function makeSTT({ provider, apiKey, language, model, baseURL }: AgentConfig['asr'], { batch = false } = {}) {
  if (provider === 'soniox') {
    const languageHints = language ? [language] : ['ja', 'en']
    return new SonioxHearingHerself({ apiKey, model: ASR_PROVIDERS.soniox.model, languageHints, enableAgentTextInput: true, ...(baseURL ? { baseUrl: baseURL } : {}) })
  }
  const opts = {
    apiKey,
    model: model || ASR_PROVIDERS[provider].model,
    ...(language ? { language } : { detectLanguage: true }),
    ...(baseURL ? { baseURL } : {}), // a local OpenAI-compatible server
    ...(baseURL || batch ? { useRealtime: false } : {}),
  }
  return provider === 'groq' ? openai.STT.withGroq(opts) : new openai.STT(opts)
}

/** Microphone frames from the renderer: 48 kHz mono Int16, resampled to 24 kHz like the console IO. */
class IpcAudioInput extends voice.AudioInput {
  #controller: ReadableStreamDefaultController<AudioFrame> | undefined
  #resampler = new AudioResampler(48000, 24000, 1)
  #on = true

  constructor() {
    super()
    this.multiStream.addInputStream(new ReadableStream<AudioFrame>({ start: (controller) => { this.#controller = controller } }))
  }

  /** `session.input.setAudioEnabled()` lands here: frames are dropped while the mic is off. */
  setAttached(on: boolean): void {
    this.#on = on
  }

  push(pcm: Int16Array): void {
    if (!this.#on) return
    for (const frame of this.#resampler.push(new AudioFrame(pcm, 48000, 1, pcm.length))) this.#controller?.enqueue(frame)
  }
}

/**
 * Lumi's words, as the LLM writes them. The window paces them to her voice; `current` is the
 * reply being spoken, so an interrupted one can be cut where she stopped.
 */
class IpcTextOutput extends TextOutput {
  current = { text: '' }
  #send: SendToPage
  #ended = true

  constructor(send: SendToPage) {
    super()
    this.#send = send
  }

  async captureText(text: string | voice.TimedString): Promise<void> {
    if (this.#ended) {
      this.current = { text: '' } // replies run one at a time, so this is the one being spoken
      this.#ended = false
    }
    const delta = typeof text === 'string' ? text : text.text
    this.current.text += delta
    this.#send('agent:text', delta)
  }

  flush(): void {
    this.#ended = true
    this.#send('agent:flush')
  }
}

// Segment ids never repeat across sessions, so a late playback report can't land on another session's segment.
let segments = 0

/**
 * Voice to the renderer. Each segment (frames up to a flush) is played there, and the renderer
 * reports back how much of it played. An interrupted reply is kept only up to that point.
 */
class IpcAudioOutput extends voice.AudioOutput {
  #seg = 0
  #send: SendToPage
  #text: IpcTextOutput
  #open = false
  #unfinished = new Map<number, { text: string }>() // seg -> the reply it speaks
  #drained: (() => void)[] = []

  constructor(send: SendToPage, text: IpcTextOutput) {
    super(48000, undefined, { pause: true })
    this.#send = send
    this.#text = text
  }

  async captureFrame(frame: AudioFrame): Promise<void> {
    await super.captureFrame(frame)
    if (!this.#open) {
      this.#open = true
      this.#unfinished.set((this.#seg = ++segments), this.#text.current)
      this.onPlaybackStarted(Date.now())
    }
    this.#send('audio:frame', { seg: this.#seg, channels: frame.channels, pcm: frame.data.slice() })
  }

  flush(): void {
    super.flush()
    if (!this.#open) return
    this.#open = false
    this.#send('audio:flush', { seg: this.#seg })
  }

  clearBuffer(): void {
    this.#open = false
    if (this.#unfinished.size) this.#send('audio:clear')
  }

  pause(): void { this.#send('audio:pause') }
  resume(): void { this.#send('audio:resume') }

  /** The renderer finished a segment, or stopped it early. */
  played({ seg, ms, interrupted }: FromPage['played'][0]): void {
    const reply = this.#unfinished.get(seg)
    if (!reply) return
    this.#unfinished.delete(seg)
    const seconds = ms / 1000
    this.onPlaybackFinished({
      playbackPosition: seconds,
      interrupted,
      ...(interrupted ? { synchronizedTranscript: cutAt(reply.text, seconds) } : {}),
    })
    if (!this.#unfinished.size) this.#drained.splice(0).forEach((resolve) => resolve())
  }

  /** Resolves once the window has reported every segment it was given. */
  drained(): Promise<void> {
    return this.#unfinished.size ? new Promise((resolve) => this.#drained.push(resolve)) : Promise.resolve()
  }

  /** The renderer (re)loaded: whatever it was playing is gone. */
  reset(): void {
    this.#open = false
    for (const seg of [...this.#unfinished.keys()]) this.played({ seg, ms: 0, interrupted: true })
  }
}

/**
 * When the user cuts in, the framework copies the history for the next reply before her cut-off
 * reply is saved, so the LLM would not know what she had just said. Before each LLM call, wait
 * until the window has reported where she stopped (the framework saves the reply in that tick)
 * and add whatever is missing.
 */
class Character extends voice.Agent {
  #audio: IpcAudioOutput

  constructor(options: voice.AgentOptions<unknown>, audio: IpcAudioOutput) {
    super(options)
    this.#audio = audio
  }

  async llmNode(chatCtx: llm.ChatContext, toolCtx: llm.ToolContext, modelSettings: voice.ModelSettings) {
    await this.#audio.drained()
    await new Promise((resolve) => setTimeout(resolve))
    for (const item of this.chatCtx.items) if (!chatCtx.getById(item.id)) chatCtx.insert(item)
    return voice.Agent.default.llmNode(this, chatCtx, toolCtx, modelSettings)
  }
}

const describe = (ev: voice.ErrorEvent | voice.CloseEvent, t: Translate) => {
  const failure = ev.error as { type?: string; error?: Error } | null // an STT/LLM/TTS error wraps the Error
  const error = (failure?.error ?? failure) as Error | null
  const where = ['stt', 'llm', 'tts'].find((w) => String(failure?.type ?? '').split('_')[0] === w)
  return `${where ? `${t(`where.${where}`)}: ` : ''}${error?.message ?? String(error)}`
}

/**
 * Start a session. `mode` is 'ptt' (the user holds a key to talk; typing always works) or
 * 'call' (hands-free: the framework decides when the user is done and lets them cut in).
 */
export async function createAgent(
  { aniwaffle, llm, asr, persona, mode = 'ptt', chatCtx, t = translator('en') }: AgentConfig & { mode?: Mode; chatCtx?: llm.ChatContext; t?: Translate },
  send: SendToPage,
  onClose?: (reason: string) => void,
) {
  const input = new IpcAudioInput()
  const text = new IpcTextOutput(send)
  const audio = new IpcAudioOutput(send, text)
  const waffle = new WaffleTTS(aniwaffle)
  // Push-to-talk with a recognizer that writes nothing until the user stops (all but Soniox): LiveKit's manual turn drops a
  // transcript that comes after the turn is committed, and with the mic off on release its VAD never hears the silence
  // that ends the speech, so nothing was heard at all. Here the held audio is recognized in one piece on release instead,
  // and sent like a typed message. Calls keep LiveKit's pipeline: the mic stays open, so the silence does arrive.
  const batch = mode !== 'call' && Boolean(asr?.apiKey) && asr.provider !== 'soniox'
  const stt = asr?.apiKey ? makeSTT(asr, { batch }) : undefined
  // Soniox hears words while the user is still talking, so only words cut her off, not a cough, a keyboard or
  // her own voice. OpenAI (realtime), Groq and custom servers only transcribe after the user stops: no word gate there.
  const streaming = asr?.provider === 'soniox'
  const session = new voice.AgentSession({
    llm: makeLLM(llm),
    tts: waffle,
    ...(stt && !batch ? { stt } : { vad: null }),
    turnHandling: {
      // LiveKit's end-of-turn model needs its worker's inference process; here the user's turn ends on silence (VAD).
      turnDetection: mode === 'call' ? 'vad' : 'manual',
      interruption: { mode: 'vad', minWords: streaming ? 1 : 0 }, // 'adaptive' needs LiveKit Cloud
    },
    // By default a few failed replies close the session. Here each error is shown and she keeps listening.
    connOptions: { maxUnrecoverableErrors: Infinity },
  })
  session.input.audio = input
  session.output.audio = audio
  session.output.transcription = text

  const Ev = voice.AgentSessionEventTypes
  session.on(Ev.AgentStateChanged, (ev) => send('agent:state', ev.newState))
  session.on(Ev.UserStateChanged, (ev) => {
    if (ev.newState === 'speaking') waffle.prewarm()
    send('user:state', ev.newState)
  })
  session.on(Ev.UserInputTranscribed, (ev) => send('user:text', { text: ev.transcript, final: ev.isFinal }))
  session.on(Ev.Error, (ev) => send('agent:error', describe(ev, t)))
  let closing = false
  session.on(Ev.Close, (ev) => { if (!closing) onClose?.(ev.error ? describe(ev, t) : ev.reason) })

  // A closed session throws; show it instead of crashing the main process.
  const guard = (action: () => void) => {
    try {
      action()
    } catch (error) {
      send('agent:error', (error as Error).message)
    }
  }

  const instructions = `${persona || DEFAULT_PERSONA}\n\n${waffleTagRules({ stereo: aniwaffle.model?.includes('stereo') })}\n\n${ACTING_RULES}`
  const character = new Character({ instructions, chatCtx }, audio)
  await session.start({ agent: character })
  if (mode !== 'call') session.input.setAudioEnabled(false)
  waffle.prewarm()

  let held: AudioFrame[] | undefined // the frames of a push-to-talk press, when recognized in one piece (batch)
  let heldResampler: AudioResampler | undefined // to 16 kHz, what Whisper hears anyway: a third of the upload, about 0.5 s instead of 1.2–1.5 s on Groq
  let presses = 0
  function holdStart() {
    presses++
    held = []
    heldResampler = new AudioResampler(48000, 16000, 1)
    // Open the connection while the key is held: the service drops idle ones within seconds, and a fresh one costs
    // ~0.45 s on release (Groq: 0.86 s instead of 1.34 s). A free request to the same service, answer unused.
    const base = asr.baseURL || (asr.provider === 'groq' ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1')
    fetch(`${base.replace(/\/+$/, '')}/models`, { headers: { Authorization: `Bearer ${asr.apiKey}` } }).then((r) => r.arrayBuffer()).catch(() => {})
    waffle.prewarm()
    guard(() => session.interrupt())
  }
  async function holdEnd() {
    const frames = held && [...held, ...heldResampler!.flush()]
    held = undefined
    const press = presses
    if (!frames || frames.reduce((n, f) => n + f.samplesPerChannel, 0) < 16000 * 0.3) return // a tap, not speech
    try {
      const text = (await stt!.recognize(frames)).alternatives?.[0]?.text?.trim() ?? ''
      if (press !== presses || closing) return // pressed again meanwhile: that press wins
      send('user:text', { text, final: true })
      if (text) guard(() => session.generateReply({ userInput: text }))
    } catch (error) {
      send('agent:error', `${t('where.stt')}: ${(error as Error).message}`)
    }
  }

  return {
    session,
    mode,
    /** The conversation so far, to carry into the next session. */
    history: () => character.chatCtx.copy({ excludeInstructions: true, excludeEmptyMessage: true, excludeHandoff: true, excludeConfigUpdate: true }),
    mic: (pcm: Int16Array) => (held ? held.push(...heldResampler!.push(new AudioFrame(pcm, 48000, 1, pcm.length))) : input.push(pcm)),
    played: (ev: FromPage['played'][0]) => audio.played(ev),
    rendererReset: () => audio.reset(),
    prewarm: () => waffle.prewarm(),
    /** Her words as her voice plays them (`end` once the reply is done or cut off), for Soniox's agent text. */
    spoken({ text = '', end = false }: FromPage['spoken'][0]) {
      const stream = stt instanceof SonioxHearingHerself ? stt.current : undefined
      if (!stream) return
      try {
        stream.pushAgentText(text, end ? { endOfSegment: true } : {})
      } catch {} // not connected yet: dropped, as the plugin does
    },
    /** Push-to-talk, following LiveKit's push_to_talk example. */
    ptt(down: boolean) {
      if (batch) return down ? holdStart() : holdEnd()
      guard(() => {
        if (down) {
          waffle.prewarm()
          session.interrupt()
          session.clearUserTurn()
          session.input.setAudioEnabled(true)
        } else {
          if (mode !== 'call') session.input.setAudioEnabled(false)
          session.commitUserTurn()
        }
      })
    },
    say(text: string) {
      guard(() => {
        session.interrupt()
        session.generateReply({ userInput: text })
      })
    },
    async close() {
      closing = true
      // Stop her first and let the window report where her voice stopped: closing right away keeps her whole reply.
      try {
        session.interrupt()
      } catch {} // already closed
      await Promise.race([audio.drained(), new Promise((resolve) => setTimeout(resolve, 1000))])
      await new Promise((resolve) => setTimeout(resolve, 50))
      await session.close()
      await waffle.close()
    },
  }
}

/** Voices this Aniwaffle key can use: [{ id, name }]. */
export async function listVoices({ baseUrl = 'https://aniwaffle.com', apiKey }: { baseUrl?: string; apiKey: string }): Promise<Voice[]> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/v1/voices`, {
    headers: { Authorization: `Bearer ${apiKey}`, 'User-Agent': USER_AGENT },
  })
  if (res.status === 401) throw Object.assign(new Error('Aniwaffle key is invalid'), { key: 'error.awKeyInvalid' })
  if (!res.ok) throw new Error(`Aniwaffle ${res.status}`)
  const { voices } = (await res.json()) as { voices: Voice[] }
  return voices.map(({ id, name }) => ({ id, name }))

}
