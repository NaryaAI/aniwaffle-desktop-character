// Waffle TTS for LiveKit Agents, over the public /v1/tts/stream WebSocket.
// One request per reply: text deltas go in as the LLM writes them, and each sentence
// whose Waffle tags are closed is flushed so it is spoken right away.
import { APIConnectionError, APIStatusError, AudioByteStream, shortuuid, tts } from '@livekit/agents'
import WebSocket from 'ws'

const RATE = 48000 // always pcm_48000 (best quality Waffle serves)
const FRAME = RATE / 50 // 20 ms frames: short lookahead before the first audio
const FLUSH = tts.SynthesizeStream.FLUSH_SENTINEL

export const endsSentence = (text) => /[。！？!?…♪\n]\s*$/.test(text)

/** Waffle spans still open at the end of `text`; a flush is only safe at 0. */
export function openSpans(text) {
  let depth = 0
  for (const [, closing] of text.matchAll(/<(\/?)[a-z][a-z:]*>/g)) depth += closing ? -1 : 1
  return depth
}

/** The words without Waffle tags, for subtitles. */
export const spokenText = (text) => text.replace(/<\/?[a-z][a-z:]*>|\[[a-z]+\]/g, '')

export class WaffleTTS extends tts.TTS {
  label = 'aniwaffle.TTS'
  #config
  #spare

  constructor({ apiKey, baseUrl = 'https://aniwaffle.com', voiceId, model = 'waffle:0.1-flash-preview' }) {
    const channels = model.includes('stereo') ? 2 : 1
    super(RATE, channels, { streaming: true })
    const url = `${baseUrl.replace(/^http/, 'ws').replace(/\/+$/, '')}/v1/tts/stream`
    this.#config = { url, apiKey, voiceId, model, channels }
  }

  get model() { return this.#config.model }
  get provider() { return 'aniwaffle' }
  get config() { return this.#config }

  /** Open the next reply's socket now: the handshake (~1 s) then overlaps the user's turn. */
  prewarm() {
    if (this.#spare?.readyState <= WebSocket.OPEN) return
    this.#spare = connect(this.#config)
    this.#spare.on('error', () => {}) // a dead spare is replaced in takeSocket()
  }

  async close() {
    this.#spare?.close()
    this.#spare = undefined
  }

  takeSocket() {
    const ws = this.#spare
    this.#spare = undefined
    return ws?.readyState <= WebSocket.OPEN ? ws : connect(this.#config)
  }

  synthesize(text, connOptions, abortSignal) {
    return new WaffleChunkedStream(this, text, connOptions, abortSignal)
  }

  stream(options) {
    return new WaffleSynthesizeStream(this, options?.connOptions)
  }
}

class WaffleSynthesizeStream extends tts.SynthesizeStream {
  label = 'aniwaffle.SynthesizeStream'
  #tts

  constructor(waffle, connOptions) {
    super(waffle, connOptions)
    this.#tts = waffle
  }

  async run() {
    const self = this
    const texts = (async function* () {
      for await (const input of self.input) {
        if (input !== FLUSH) self.markStarted()
        yield input
      }
    })()
    await publish(this, this.#tts, texts)
    if (!this.abortSignal.aborted) this.queue.put(tts.SynthesizeStream.END_OF_STREAM)
  }
}

class WaffleChunkedStream extends tts.ChunkedStream {
  label = 'aniwaffle.ChunkedStream'
  #tts

  constructor(waffle, text, connOptions, abortSignal) {
    super(text, waffle, connOptions, abortSignal)
    this.#tts = waffle
  }

  async run() {
    await publish(this, this.#tts, [this.inputText])
  }
}

/** Speak `texts` and put the audio on `stream.queue`, marking the last frame final. */
async function publish(stream, waffle, texts) {
  const requestId = shortuuid()
  let last
  if (stream.abortSignal.aborted) return
  await speak(waffle.takeSocket(), waffle.config, texts, stream.abortSignal, (frame) => {
    if (last) stream.queue.put({ requestId, segmentId: requestId, frame: last, final: false })
    last = frame
  })
  if (last && !stream.abortSignal.aborted) stream.queue.put({ requestId, segmentId: requestId, frame: last, final: true })
}

const connect = (config) => new WebSocket(config.url, { headers: { Authorization: `Bearer ${config.apiKey}` } })

/** One Waffle request on `ws`. Resolves when the server finishes, or quietly when `signal` aborts. */
async function speak(ws, config, texts, signal, onFrame) {
  const bytes = new AudioByteStream(RATE, config.channels, FRAME)
  const finished = new Promise((resolve, reject) => {
    ws.on('message', (data) => {
      const event = JSON.parse(data)
      if (event.event === 'audio') {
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
      await new Promise((resolve, reject) => {
        ws.once('open', resolve)
        finished.catch(reject)
      })
    }
    ws.send(JSON.stringify({
      event: 'start',
      request: { voice_id: config.voiceId, model: config.model, output_format: 'pcm_48000', realtime: true },
    }))
    let sent = ''
    for await (const text of texts) {
      if (signal.aborted) return
      if (text === FLUSH) {
        if (sent && openSpans(sent) === 0) ws.send('{"event":"flush"}')
        continue
      }
      if (!text) continue
      sent += text
      ws.send(JSON.stringify({ event: 'text', text }))
      if (endsSentence(sent) && openSpans(sent) === 0) ws.send('{"event":"flush"}')
    }
    if (!sent.trim() || signal.aborted) return
    ws.send('{"event":"stop"}')
    await finished
  } catch (error) {
    if (!signal.aborted) throw error
  } finally {
    signal.removeEventListener('abort', abort)
    ws.close()
  }
}
