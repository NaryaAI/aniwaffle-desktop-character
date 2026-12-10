// The whole voice loop without Electron: real Waffle TTS, a mock OpenAI-compatible LLM and ASR on localhost, and a
// fake character window that "plays" audio in real time. Needs an Aniwaffle key (ANIWAFFLE_URL picks another server):
//   ANIWAFFLE_API_KEY=… node --test test/
import type { llm } from '@livekit/agents'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { WebSocketServer } from 'ws'
import { createAgent, type AgentConfig } from '../src/main/agent.ts'
import { WaffleTTS } from '../src/main/waffle-tts.ts'
import type { Mode, ToPage } from '../src/shared/ipc.ts'

type Agent = Awaited<ReturnType<typeof createAgent>>
type Message = { role: string; content: string }
type Truthy<T> = Exclude<T, false | 0 | '' | null | undefined>

const key = process.env.ANIWAFFLE_API_KEY
const skip = !key && 'needs ANIWAFFLE_API_KEY'
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const port = (server: { address(): unknown }) => (server.address() as AddressInfo).port
const LONG = '<happy>やっほー！</happy>今日はね、すっごくいい天気なんだよ。お散歩とか行きたくなっちゃうよね。そうだ、帰りにおいしいケーキ屋さんに寄ってみない？いちごのタルトが新しく出たんだって。'
const HEARD = 'ねえルミ、ちょっと質問してもいい？'

const llmCalls: Message[][] = []
let server: http.Server | undefined
let base = ''
let speech = new Int16Array()

async function until<T>(check: () => T, ms = 15000, what = 'condition'): Promise<Truthy<T>> {
  const end = performance.now() + ms
  while (performance.now() < end) {
    const value = check()
    if (value) return value as Truthy<T>
    await sleep(20)
  }
  throw new Error(`timed out waiting for ${what}`)
}

before(async () => {
  if (skip) return
  server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const url = req.url ?? ''
    if (url.endsWith('/chat/completions')) {
      llmCalls.push(JSON.parse(body).messages)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'mock', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      for (let i = 0; i < LONG.length; i += 4) {
        res.write(chunk({ content: LONG.slice(i, i + 4) }))
        await sleep(15)
      }
      res.write(chunk({}, 'stop'))
      res.end('data: [DONE]\n\n')
    } else if (url.endsWith('/audio/transcriptions')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ text: HEARD }))
    } else {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${port(server)}/v1`

  // What the user says into the microphone, voiced by Waffle so VAD hears real speech.
  const parts: Int16Array[] = []
  const waffle = new WaffleTTS({ apiKey: key!, baseUrl: process.env.ANIWAFFLE_URL, voiceId: 'builtin_voice_040' })
  for await (const { frame } of waffle.synthesize('ちょっと待って、質問があるの。')) parts.push(frame.data.slice())
  speech = Int16Array.from(parts.flatMap((p) => [...p]))
})

after(() => server?.close())

const config = (mode: Mode, withAsr = false): AgentConfig & { mode: Mode } => ({
  mode,
  aniwaffle: { apiKey: key ?? '', baseUrl: process.env.ANIWAFFLE_URL ?? 'https://aniwaffle.com', voiceId: 'builtin_voice_051', model: 'waffle:0.1-flash-preview' },
  llm: { provider: 'custom', apiKey: 'test', model: 'mock', baseURL: base },
  asr: withAsr ? { provider: 'openai', language: '', apiKey: 'test', model: 'whisper-1', baseURL: base } : { provider: 'none', language: '', apiKey: '' },
  persona: '',
})

/** What the window got: payload is the segment number for audio frames. */
interface Received { channel: keyof ToPage; t: number; payload: any }
interface Seg { start: number; ms: number; done: boolean; timer?: NodeJS.Timeout }

/** The character window: plays each segment in real time and reports how much played. */
function fakeWindow() {
  const w = { events: [] as Received[], segs: new Map<number, Seg>(), text: '', agent: undefined as Agent | undefined }
  const send = (channel: keyof ToPage, payload?: any) => {
    const t = performance.now()
    w.events.push({ channel, t, payload: channel === 'audio:frame' ? payload.seg : payload })
    if (channel === 'audio:frame') {
      let seg = w.segs.get(payload.seg)
      if (!seg) w.segs.set(payload.seg, seg = { start: t, ms: 0, done: false })
      seg.ms += payload.pcm.length / payload.channels / 48
    } else if (channel === 'audio:flush') {
      const seg = w.segs.get(payload.seg)!
      seg.timer = setTimeout(() => {
        seg.done = true
        w.agent!.played({ seg: payload.seg, ms: seg.ms, interrupted: false })
      }, Math.max(0, seg.start + seg.ms - t))
    } else if (channel === 'audio:clear') {
      for (const [id, seg] of w.segs) {
        if (seg.done) continue
        clearTimeout(seg.timer)
        seg.done = true
        w.agent!.played({ seg: id, ms: Math.min(t - seg.start, seg.ms), interrupted: true })
      }
    } else if (channel === 'agent:text') {
      w.text += payload
    }
  }
  const first = (channel: keyof ToPage, since = 0) => w.events.find((e) => e.channel === channel && e.t >= since)
  const allDone = () => w.segs.size > 0 && [...w.segs.values()].every((s) => s.done)
  return Object.assign(w, { send, first, allDone })
}

/** A microphone: 20 ms frames in real time, silence unless speech is queued. */
function microphone(agent: Agent) {
  const queue: Int16Array[] = []
  const timer = setInterval(() => agent.mic(queue.shift() ?? new Int16Array(960)), 20)
  return {
    speak(pcm: Int16Array) { for (let i = 0; i < pcm.length; i += 960) queue.push(Int16Array.from({ length: 960 }, (_, j) => pcm[i + j] ?? 0)) },
    get busy() { return queue.length > 0 },
    stop() { clearInterval(timer) },
  }
}

const lastAssistant = (agent: Agent) =>
  agent.session.history.items.findLast((i): i is llm.ChatMessage => i.type === 'message' && i.role === 'assistant')

test('typed message: Lumi answers with Waffle audio and subtitles', { skip }, async () => {
  const w = fakeWindow()
  const agent = w.agent = await createAgent(config('ptt'), w.send)
  try {
    const t0 = performance.now()
    agent.say('こんにちは')
    const first = await until(() => w.first('audio:frame'), 15000, 'first audio')
    await until(w.allDone, 30000, 'playback to finish')
    const seconds = [...w.segs.values()].reduce((sum, s) => sum + s.ms, 0) / 1000
    console.log(`typed: first audio ${Math.round(first.t - t0)} ms, ${seconds.toFixed(1)} s of voice`)
    assert.ok(seconds > 5)
    await until(() => w.text.includes('タルト'), 5000, 'subtitles')
    const reply = lastAssistant(agent)
    assert.ok(reply)
    assert.equal(reply.interrupted, false)
    assert.match(reply.textContent ?? '', /いちごのタルト/)

  } finally {
    await agent.close()
  }
})

test('typing while Lumi talks stops her within 0.3 s and keeps only what she said', { skip }, async () => {
  const w = fakeWindow()
  const agent = w.agent = await createAgent(config('ptt'), w.send)
  try {
    agent.say('ねえ')
    await until(() => w.first('audio:frame'), 15000, 'first audio')
    await sleep(2500)
    const callsBefore = llmCalls.length
    const cut = performance.now()
    agent.say('ストップ！')
    const clear = await until(() => w.first('audio:clear', cut), 2000, 'audio:clear')
    console.log(`typed interruption: playback cleared ${Math.round(clear.t - cut)} ms after typing`)
    assert.ok(clear.t - cut < 300)
    await until(() => llmCalls.length > callsBefore, 10000, 'next LLM call')
    const sent = llmCalls.at(-1)!
    assert.equal(sent.at(-1)!.content, 'ストップ！')
    const kept = sent.at(-2)!
    console.log(`kept after interruption: ${JSON.stringify(kept)}`)
    assert.equal(kept.role, 'assistant', 'the LLM sees what she said before she was cut off')
    assert.ok(kept.content.length > 5 && kept.content.length < LONG.length / 2, 'only up to where she was cut off')
  } finally {
    await agent.close()
  }
})

test('push-to-talk: speech in, transcript out, Lumi replies', { skip }, async () => {
  const w = fakeWindow()
  const agent = w.agent = await createAgent(config('ptt', true), w.send)
  const mic = microphone(agent)
  try {
    const callsBefore = llmCalls.length
    agent.ptt(true)
    mic.speak(speech)
    await until(() => !mic.busy, 10000, 'speech to be sent')
    agent.ptt(false) // right as the speech ends, like a person: no silence after it while the key is held
    const heard = await until(() => w.events.find((e) => e.channel === 'user:text' && e.payload.final), 10000, 'final transcript')
    assert.equal(heard.payload.text, HEARD)
    await until(() => llmCalls.length > callsBefore, 10000, 'LLM call')
    assert.ok(llmCalls.at(-1)!.at(-1)!.content.startsWith(HEARD))
    await until(() => w.first('audio:frame', heard.t), 15000, 'reply audio')
  } finally {
    mic.stop()
    await agent.close()
  }
})

test('call mode with Soniox: her own voice does not cut her off, the user\'s words do', { skip }, async () => {
  // A stand-in for Soniox: it records what the app sends and only hears words when told to.
  const soniox = { config: null as Record<string, unknown> | null, agentText: [] as { text?: string; end_of_segment?: boolean }[], words: false }
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((resolve) => wss.once('listening', resolve))
  wss.on('connection', (ws) => ws.on('message', (data, binary) => {
    if (!binary) {
      const msg = JSON.parse(data.toString())
      if (msg.model) soniox.config = msg
      if (msg.type === 'agent_text') soniox.agentText.push(msg)
    } else if (soniox.words) {
      ws.send(JSON.stringify({ tokens: [{ text: 'ちょっと待って', is_final: false, start_ms: 0, end_ms: 600 }] }))
    }
  }))
  const w = fakeWindow()
  const agent = w.agent = await createAgent({ ...config('call'), asr: { provider: 'soniox', language: '', apiKey: 'test', baseURL: `ws://127.0.0.1:${port(wss)}` } }, w.send)
  const mic = microphone(agent)
  try {
    agent.say('ねえ')
    await until(() => w.first('audio:frame'), 15000, 'first audio')
    const sent = await until(() => soniox.config, 5000, 'Soniox config')
    assert.equal(sent.model, 'stt-rt-v6')
    assert.equal(sent.enable_agent_text_input, true)
    agent.spoken({ text: 'やっほー！' })
    agent.spoken({ text: '今日はね、' })
    await until(() => soniox.agentText.length === 2, 3000, 'her words at Soniox')
    assert.deepEqual(soniox.agentText.map((m) => m.text), ['やっほー！', '今日はね、'])

    await sleep(3500) // past the echo-cancel warm-up
    const echo = performance.now()
    mic.speak(speech) // sound with no words in it (her echo): she keeps talking
    await until(() => !mic.busy, 10000, 'echo played')
    await sleep(800)
    assert.equal(w.events.find((e) => ['audio:pause', 'audio:clear'].includes(e.channel) && e.t >= echo), undefined)

    soniox.words = true
    const cut = performance.now()
    mic.speak(speech) // the user's words
    const stop = await until(() => w.events.find((e) => ['audio:pause', 'audio:clear'].includes(e.channel) && e.t >= cut), 5000, 'pause or clear')
    console.log(`Soniox barge-in: ${stop.channel} ${Math.round(stop.t - cut)} ms after the user started talking`)
    agent.spoken({ end: true })
    await until(() => soniox.agentText.at(-1)?.end_of_segment === true, 3000, 'end of her segment')
  } finally {
    mic.stop()
    await agent.close()
    wss.close()
  }
})

test('call mode: talking over Lumi interrupts her (VAD barge-in)', { skip }, async () => {
  const w = fakeWindow()
  const agent = w.agent = await createAgent(config('call', true), w.send)
  const mic = microphone(agent)
  try {
    agent.say('ねえ')
    await until(() => w.first('audio:frame'), 15000, 'first audio')
    await sleep(3500) // past the echo-cancel warm-up: the first 3 s she speaks can't be interrupted
    const cut = performance.now()
    mic.speak(speech)
    const stop = await until(() => w.events.find((e) => (e.channel === 'audio:pause' || e.channel === 'audio:clear') && e.t >= cut), 5000, 'pause or clear')
    console.log(`call barge-in: ${stop.channel} ${Math.round(stop.t - cut)} ms after the user started talking`)
    const heard = await until(() => w.events.find((e) => e.channel === 'user:text' && e.payload.final && e.t >= cut), 10000, 'final transcript')
    assert.ok(heard.payload.text.startsWith(HEARD))
    await until(() => w.first('audio:clear', cut), 5000, 'playback cleared')
    const sent = await until(() => llmCalls.at(-1)?.at(-1)?.content.startsWith(HEARD) && llmCalls.at(-1), 10000, 'reply to what the user said')
    const kept = sent.at(-2)!

    console.log(`after barge-in the LLM got: ${JSON.stringify(sent.slice(1).map((m) => [m.role, m.content]))}`)
    assert.equal(kept.role, 'assistant')
    assert.ok(kept.content.length > 5 && kept.content.length < LONG.length / 2)
  } finally {
    mic.stop()
    await agent.close()
  }
})
