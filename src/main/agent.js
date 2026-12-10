// LiveKit Agents in the Electron main process, with no LiveKit server: the session hears the
// microphone and plays its voice through the character window, over IPC.
import { initializeLogger, voice } from '@livekit/agents'
import * as anthropic from '@livekit/agents-plugin-anthropic'
import * as openai from '@livekit/agents-plugin-openai'
import * as soniox from '@livekit/agents-plugin-soniox'
import { AudioFrame, AudioResampler } from '@livekit/rtc-node'
import { cutAt } from '../shared/beats.js'
import { WaffleTTS } from './waffle-tts.js'
import { translator } from '../shared/i18n.js'

// TextOutput is not in the package's public exports. Loaded by URL, it is the same module
// instance the framework uses inside.
const { TextOutput } = await import(new URL('./voice/io.js', import.meta.resolve('@livekit/agents')).href)

initializeLogger({ pretty: false, level: process.env.DESKTOP_CHARACTER_LOG_LEVEL ?? 'warn' })

export const LLM_PROVIDERS = {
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

export const ASR_PROVIDERS = {
  soniox: { name: 'Soniox (real-time)', model: 'stt-rt-v6' }, // v5 is removed on 2026-12-15
  openai: { name: 'OpenAI', model: 'gpt-4o-mini-transcribe' },
  groq: { name: 'Groq', model: 'whisper-large-v3-turbo' },
}

export const WAFFLE_MODELS = {
  'waffle:0.1-flash-preview': 'Flash (fastest)',
  'waffle:0.1-preview': 'Mono (more nuanced)',
  'waffle:0.1-stereo-preview': 'Stereo (for headphones)',
}

export const DEFAULT_PERSONA = `You are Lumi, Aniwaffle's mascot girl, and you now live on the user's desktop.
You are bright, curious and a little nosy, and you always sound like you're having fun.
Whatever language the user speaks, reply in casual spoken Japanese, short (1 to 3 sentences).`

/** Appended to the persona so the LLM performs its lines with Waffle tags (aniwaffle.com/docs/emotion-tags). */
export function waffleTagRules({ stereo = false } = {}) {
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
 * What her drawn face and body do with the tags (src/renderer/character.js, src/shared/gestures.js), so she uses them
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

function makeLLM({ provider, apiKey, model, baseURL }) {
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
  stream(options) {
    this.current = super.stream(options)
    return this.current
  }
}

function makeSTT({ provider, apiKey, language, model, baseURL }) {
  if (provider === 'soniox') {
    const languageHints = language ? [language] : ['ja', 'zh', 'en']
    return new SonioxHearingHerself({ apiKey, model: ASR_PROVIDERS.soniox.model, languageHints, enableAgentTextInput: true, ...(baseURL ? { baseUrl: baseURL } : {}) })
  }
  const opts = {
    apiKey,
    model: model || ASR_PROVIDERS[provider].model,
    ...(language ? { language } : { detectLanguage: true }),
    ...(baseURL ? { baseURL, useRealtime: false } : {}), // a local OpenAI-compatible server
  }
  return provider === 'groq' ? openai.STT.withGroq(opts) : new openai.STT(opts)
}

/** Microphone frames from the renderer: 48 kHz mono Int16, resampled to 24 kHz like the console IO. */
class IpcAudioInput extends voice.AudioInput {
  #controller
  #resampler = new AudioResampler(48000, 24000, 1)
  #on = true

  constructor() {
    super()
    this.multiStream.addInputStream(new ReadableStream({ start: (controller) => { this.#controller = controller } }))
  }

  /** `session.input.setAudioEnabled()` lands here: frames are dropped while the mic is off. */
  setAttached(on) {
    this.#on = on
  }

  push(pcm) {
    if (!this.#on) return
    for (const frame of this.#resampler.push(new AudioFrame(pcm, 48000, 1, pcm.length))) this.#controller.enqueue(frame)
  }
}

/**
 * Lumi's words, as the LLM writes them. The window paces them to her voice; `current` is the
 * reply being spoken, so an interrupted one can be cut where she stopped.
 */
class IpcTextOutput extends TextOutput {
  current = { text: '' }
  #send
  #ended = true

  constructor(send) {
    super()
    this.#send = send
  }

  async captureText(text) {
    if (this.#ended) {
      this.current = { text: '' } // replies run one at a time, so this is the one being spoken
      this.#ended = false
    }
    const delta = typeof text === 'string' ? text : text.text
    this.current.text += delta
    this.#send('agent:text', delta)
  }

  flush() {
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
  #send
  #text
  #open = false
  #unfinished = new Map() // seg -> the reply it speaks
  #drained = []

  constructor(send, text) {
    super(48000, undefined, { pause: true })
    this.#send = send
    this.#text = text
  }

  async captureFrame(frame) {
    await super.captureFrame(frame)
    if (!this.#open) {
      this.#open = true
      this.#unfinished.set((this.#seg = ++segments), this.#text.current)
      this.onPlaybackStarted(Date.now())
    }
    this.#send('audio:frame', { seg: this.#seg, channels: frame.channels, pcm: frame.data.slice() })
  }

  flush() {
    super.flush()
    if (!this.#open) return
    this.#open = false
    this.#send('audio:flush', { seg: this.#seg })
  }

  clearBuffer() {
    this.#open = false
    if (this.#unfinished.size) this.#send('audio:clear')
  }

  pause() { this.#send('audio:pause') }
  resume() { this.#send('audio:resume') }

  /** The renderer finished a segment, or stopped it early. */
  played({ seg, ms, interrupted }) {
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
  drained() {
    return this.#unfinished.size ? new Promise((resolve) => this.#drained.push(resolve)) : Promise.resolve()
  }

  /** The renderer (re)loaded: whatever it was playing is gone. */
  reset() {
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
  #audio

  constructor(options, audio) {
    super(options)
    this.#audio = audio
  }

  async llmNode(chatCtx, toolCtx, modelSettings) {
    await this.#audio.drained()
    await new Promise((resolve) => setTimeout(resolve))
    for (const item of this.chatCtx.items) if (!chatCtx.getById(item.id)) chatCtx.insert(item)
    return voice.Agent.default.llmNode(this, chatCtx, toolCtx, modelSettings)
  }
}

const describe = (ev, t) => {
  const error = ev.error?.error ?? ev.error
  const where = ['stt', 'llm', 'tts'].find((w) => String(ev.error?.type ?? '').split('_')[0] === w)
  return `${where ? `${t(`where.${where}`)}: ` : ''}${error?.message ?? String(error)}`
}

/**
 * Start a session. `mode` is 'ptt' (the user holds a key to talk; typing always works) or
 * 'call' (hands-free: the framework decides when the user is done and lets them cut in).
 */
export async function createAgent({ aniwaffle, llm, asr, persona, mode = 'ptt', chatCtx, t = translator('en') }, send, onClose) {
  const input = new IpcAudioInput()
  const text = new IpcTextOutput(send)
  const audio = new IpcAudioOutput(send, text)
  const waffle = new WaffleTTS(aniwaffle)
  const stt = asr?.apiKey ? makeSTT(asr) : undefined
  // Soniox hears words while the user is still talking, so only words cut her off, not a cough, a keyboard or
  // her own voice. OpenAI (realtime), Groq and custom servers only transcribe after the user stops: no word gate there.
  const streaming = asr?.provider === 'soniox'
  const session = new voice.AgentSession({
    llm: makeLLM(llm),
    tts: waffle,
    ...(stt ? { stt } : { vad: null }),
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
  const guard = (action) => {
    try {
      action()
    } catch (error) {
      send('agent:error', error.message)
    }
  }

  const instructions = `${persona || DEFAULT_PERSONA}\n\n${waffleTagRules({ stereo: aniwaffle.model?.includes('stereo') })}\n\n${ACTING_RULES}`
  const character = new Character({ instructions, chatCtx }, audio)
  await session.start({ agent: character })
  if (mode !== 'call') session.input.setAudioEnabled(false)
  waffle.prewarm()

  return {
    session,
    mode,
    /** The conversation so far, to carry into the next session. */
    history: () => character.chatCtx.copy({ excludeInstructions: true, excludeEmptyMessage: true, excludeHandoff: true, excludeConfigUpdate: true }),
    mic: (pcm) => input.push(pcm),
    played: (ev) => audio.played(ev),
    rendererReset: () => audio.reset(),
    prewarm: () => waffle.prewarm(),
    /** Her words as her voice plays them (`end` once the reply is done or cut off), for Soniox's agent text. */
    spoken({ text = '', end = false }) {
      if (!stt?.current) return
      try {
        stt.current.pushAgentText(text, end ? { endOfSegment: true } : {})
      } catch {} // not connected yet: dropped, as the plugin does
    },
    /** Push-to-talk, following LiveKit's push_to_talk example. */
    ptt(down) {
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
    say(text) {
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
export async function listVoices({ baseUrl = 'https://aniwaffle.com', apiKey }) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/v1/voices`, { headers: { Authorization: `Bearer ${apiKey}` } })
  if (res.status === 401) throw Object.assign(new Error('Aniwaffle key is invalid'), { key: 'error.awKeyInvalid' })
  if (!res.ok) throw new Error(`Aniwaffle ${res.status}`)
  const { voices } = await res.json()
  return voices.map(({ id, name }) => ({ id, name }))
}
