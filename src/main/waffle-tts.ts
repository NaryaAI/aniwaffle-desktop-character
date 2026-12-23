// Waffle TTS for LiveKit Agents, over the public /v1/tts/stream WebSocket.
// One request per reply: text deltas go in as the LLM writes them, and each sentence
// whose Waffle tags are closed is flushed so it is spoken right away.
import { APIConnectionError, APIStatusError, shortuuid, tts, type APIConnectOptions } from '@livekit/agents'
import { AudioFrame } from '@livekit/rtc-node'
import { createRequire } from 'node:module'
import WebSocket from 'ws'

const { name, version } = createRequire(import.meta.url)('../../package.json') as { name: string; version: string }
/** Sent with every Aniwaffle request, so the service can tell this app's traffic, and its versions, apart. */
export const USER_AGENT = `${name}/${version}`

const RATE = 48000 // always pcm_48000 (best quality Waffle serves)
const FRAME = RATE / 50 // 20 ms frames: short lookahead before the first audio
/** "Speak what you have": LiveKit's flush, as it reaches speak(). */
const FLUSH = Symbol('flush')
type Text = string | typeof FLUSH

export interface WaffleOptions { apiKey: string; baseUrl?: string; voiceId: string; model?: string }
interface WaffleConfig { url: string; apiKey: string; voiceId: string; model: string; channels: number }

/** A sentence end: a run of these marks, with the span closings right after it. */
const SENTENCE_END = /[。！？!?…♪\n]+(?:\s*<\/[a-z][a-z:]*>)*/g
/** Something to say, not only spaces and punctuation. */
const speakable = (text: string) => /[^\s\p{P}]/u.test(text)

/** Where `pending` can be cut after its last finished sentence with no span open (0: nowhere yet). */
function sentenceCut(sent: string, pending: string): number {
  let cut = 0
  for (const m of pending.matchAll(SENTENCE_END)) {
    const at = m.index + m[0].length
    if (/^\s*(<\/|<$|$)/.test(pending.slice(at))) continue // more marks or a closing tag may still come
    if (openSpans(sent + pending.slice(0, at)) === 0) cut = at
  }
  return cut
}

/** Waffle spans still open at the end of `text`; a flush is only safe at 0. */
export function openSpans(text: string): number {
  let depth = 0
  for (const [, closing] of text.matchAll(/<(\/?)[a-z][a-z:]*>/g)) depth += closing ? -1 : 1
  return depth
}

/** The words without Waffle tags, for subtitles. */
export const spokenText = (text: string): string => text.replace(/<\/?[a-z][a-z:]*>|\[[a-z]+\]/g, '')

export class WaffleTTS extends tts.TTS {
  label = 'aniwaffle.TTS'
  #config: WaffleConfig
  #spare: WebSocket | undefined

  constructor({ apiKey, baseUrl = 'https://aniwaffle.com', voiceId, model = 'waffle:0.1-flash-preview' }: WaffleOptions) {
    const channels = model.includes('stereo') ? 2 : 1
    super(RATE, channels, { streaming: true })
    const url = `${baseUrl.replace(/^http/, 'ws').replace(/\/+$/, '')}/v1/tts/stream`
    this.#config = { url, apiKey, voiceId, model, channels }
  }

  get model(): string { return this.#config.model }
  get provider(): string { return 'aniwaffle' }
  get config(): WaffleConfig { return this.#config }

  /** Open the next reply's socket now: the handshake (~1 s) then overlaps the user's turn. */
  prewarm(): void {
    if (this.#spare && this.#spare.readyState <= WebSocket.OPEN) return
    this.#spare = connect(this.#config)
    this.#spare.on('error', () => {}) // a dead spare is replaced in takeSocket()
  }

  async close(): Promise<void> {
    this.#spare?.close()
    this.#spare = undefined
  }

  takeSocket(): WebSocket {
    const ws = this.#spare
    this.#spare = undefined
    return ws && ws.readyState <= WebSocket.OPEN ? ws : connect(this.#config)
  }

  synthesize(text: string, connOptions?: APIConnectOptions, abortSignal?: AbortSignal): tts.ChunkedStream {
    return new WaffleChunkedStream(this, text, connOptions, abortSignal)
  }

  stream(options?: { connOptions?: APIConnectOptions }): tts.SynthesizeStream {
    return new WaffleSynthesizeStream(this, options?.connOptions)
  }
}

class WaffleSynthesizeStream extends tts.SynthesizeStream {
  label = 'aniwaffle.SynthesizeStream'
  #tts: WaffleTTS

  constructor(waffle: WaffleTTS, connOptions?: APIConnectOptions) {
    super(waffle, connOptions)
    this.#tts = waffle
  }

  protected async run(): Promise<void> {
    const self = this
    const texts = (async function* (): AsyncGenerator<Text> {
      for await (const input of self.input) {
        if (input === WaffleSynthesizeStream.FLUSH_SENTINEL) {
          yield FLUSH
          continue
        }
        self.markStarted()
        yield input
      }
    })()
    await publish((audio) => this.queue.put(audio), this.abortSignal, this.#tts, texts)
    if (!this.abortSignal.aborted) this.queue.put(tts.SynthesizeStream.END_OF_STREAM)
  }
}

class WaffleChunkedStream extends tts.ChunkedStream {
  label = 'aniwaffle.ChunkedStream'
  #tts: WaffleTTS

  constructor(waffle: WaffleTTS, text: string, connOptions?: APIConnectOptions, abortSignal?: AbortSignal) {
    super(text, waffle, connOptions, abortSignal)
    this.#tts = waffle
  }

  protected async run(): Promise<void> {
    await publish((audio) => this.queue.put(audio), this.abortSignal, this.#tts, [this.inputText])
  }
}

/** Speak `texts` and hand the audio to `put`, marking the last frame final. */
async function publish(put: (audio: tts.SynthesizedAudio) => void, signal: AbortSignal, waffle: WaffleTTS, texts: AsyncIterable<Text> | Iterable<Text>) {
  const requestId = shortuuid()
  let last: AudioFrame | undefined
  if (signal.aborted) return
  await speak(waffle.takeSocket(), waffle.config, texts, signal, (frame) => {
    if (last) put({ requestId, segmentId: requestId, frame: last, final: false })
    last = frame
  })
  if (last && !signal.aborted) put({ requestId, segmentId: requestId, frame: last, final: true })
}

const connect = (config: WaffleConfig) =>
  new WebSocket(config.url, { headers: { Authorization: `Bearer ${config.apiKey}`, 'User-Agent': USER_AGENT } })

/**
 * Slices raw signed 16-bit interleaved PCM into fixed-length AudioFrames.
 * Replaces @livekit/agents' AudioByteStream, which passes bytes / 2 as samplesPerChannel
 * instead of bytes / (2 * channels) and reports double duration for stereo audio.
 */
export class PcmFrames {
  #rate: number
  #channels: number
  #bytesPerFrame: number
  #buf: Uint8Array = new Uint8Array(0)

  constructor(sampleRate: number, channels: number, samplesPerChannel: number) {
    this.#rate = sampleRate
    this.#channels = channels
    this.#bytesPerFrame = channels * samplesPerChannel * 2
  }

  get channels(): number { return this.#channels }

  write(chunk: Uint8Array): AudioFrame[] {
    if (!chunk.byteLength) return []
    const combined = new Uint8Array(this.#buf.byteLength + chunk.byteLength)
    combined.set(this.#buf)
    combined.set(chunk, this.#buf.byteLength)
    let offset = 0
    const frames: AudioFrame[] = []
    while (combined.byteLength - offset >= this.#bytesPerFrame) {
      const slice = combined.slice(offset, offset + this.#bytesPerFrame)
      frames.push(new AudioFrame(new Int16Array(slice.buffer), this.#rate, this.#channels, slice.byteLength / (2 * this.#channels)))
      offset += this.#bytesPerFrame
    }
    this.#buf = combined.subarray(offset)
    return frames
  }

  flush(): AudioFrame[] {
    const sampleBytes = 2 * this.#channels
    const usable = this.#buf.byteLength - (this.#buf.byteLength % sampleBytes)
    if (!usable) {
      this.#buf = new Uint8Array(0)
      return []
    }
    const slice = this.#buf.slice(0, usable)
    this.#buf = new Uint8Array(0)
    return [new AudioFrame(new Int16Array(slice.buffer), this.#rate, this.#channels, usable / sampleBytes)]
  }
}

/** One Waffle request on `ws`. Resolves when the server finishes, or quietly when `signal` aborts. */
async function speak(ws: WebSocket, config: WaffleConfig, texts: AsyncIterable<Text> | Iterable<Text>, signal: AbortSignal, onFrame: (frame: AudioFrame) => void) {
  let bytes = new PcmFrames(RATE, config.channels, FRAME)
  const finished = new Promise<void>((resolve, reject) => {
    ws.on('message', (data) => {
      if (signal.aborted) return // audio still arrives while the socket closes, and LiveKit's queue is closed by then
      const event = JSON.parse(String(data))
      if (event.event === 'audio') {
        if (typeof event.channels === 'number' && event.channels > 0 && event.channels !== bytes.channels) {
          bytes = new PcmFrames(RATE, event.channels, FRAME)
        }
        for (const frame of bytes.write(Buffer.from(event.audio, 'base64'))) onFrame(frame)
      } else if (event.event === 'finish') {
        for (const frame of bytes.flush()) onFrame(frame)
        resolve()
      } else if (event.event === 'error') {
        reject(new APIStatusError({
          message: `Aniwaffle ${event.code}${event.detail ? `: ${event.detail}` : ''}`,
          options: { statusCode: -1, retryable: false },
        }))
      }
    })
    ws.on('error', (error) => reject(new APIConnectionError({ message: `Aniwaffle: ${error.message}` })))
    ws.on('close', (code) => reject(new APIConnectionError({ message: `Aniwaffle closed the stream (${code})` })))
  })
  finished.catch(() => {}) // observed below; aborts leave it rejected on purpose
  const abort = () => ws.close()
  signal.addEventListener('abort', abort, { once: true })
  try {
    if (ws.readyState !== WebSocket.OPEN) {
      await new Promise<void>((resolve, reject) => {
        ws.once('open', resolve)
        finished.catch(reject)
      })
    }
    ws.send(JSON.stringify({
      event: 'start',
      request: { voice_id: config.voiceId, model: config.model, output_format: 'pcm_48000', realtime: true },
    }))
    // Waffle speaks only on flush or stop, so text goes out a finished sentence at a time, each with a flush.
    // (Chunks don't end at sentence ends: LiveKit's markdown filter holds each 。！？ back for the next one.)
    let sent = ''
    let pending = ''
    let unflushed = ''
    const sendUpTo = (cut: number) => {

      const text = pending.slice(0, cut)
      pending = pending.slice(cut)
      if (text) ws.send(JSON.stringify({ event: 'text', text }))
      sent += text
      unflushed += text
      if (speakable(unflushed) && openSpans(sent) === 0) {
        ws.send('{"event":"flush"}')
        unflushed = ''
      }
    }
    for await (const text of texts) {
      if (signal.aborted) return
      if (text === FLUSH) sendUpTo(pending.length)
      else if (text) {
        pending += text
        sendUpTo(sentenceCut(sent, pending))
      }
    }
    if (signal.aborted) return
    sendUpTo(pending.length)
    if (!sent.trim()) return
    ws.send('{"event":"stop"}')
    await finished
  } catch (error) {
    if (!signal.aborted) throw error
  } finally {
    signal.removeEventListener('abort', abort)
    ws.close()
  }
}
