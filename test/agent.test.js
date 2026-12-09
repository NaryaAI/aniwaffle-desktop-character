// The whole voice loop without Electron: real Waffle TTS (dev key), a mock OpenAI-compatible
// LLM and ASR on localhost, and a fake character window that "plays" audio in real time.
//   ANIWAFFLE_API_KEY=… ANIWAFFLE_URL=https://dev.aniwaffle.com node --test test/
import assert from 'node:assert/strict'
import http from 'node:http'
import { after, before, test } from 'node:test'
import { WebSocketServer } from 'ws'
import { createAgent } from '../src/main/agent.js'
import { WaffleTTS } from '../src/main/waffle-tts.js'

const key = process.env.ANIWAFFLE_API_KEY
const skip = !key && 'needs ANIWAFFLE_API_KEY'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const LONG = '<happy>やっほー！</happy>今日はね、すっごくいい天気なんだよ。お散歩とか行きたくなっちゃうよね。そうだ、帰りにおいしいケーキ屋さんに寄ってみない？いちごのタルトが新しく出たんだって。'
const HEARD = 'ねえルミ、ちょっと質問してもいい？'

const llmCalls = []
let server, base, speech

async function until(check, ms = 15000, what = 'condition') {
  const end = performance.now() + ms
  while (performance.now() < end) {
    const value = check()
    if (value) return value
    await sleep(20)
  }
  throw new Error(`timed out waiting for ${what}`)
}

before(async () => {
  if (skip) return
  server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    if (req.url.endsWith('/chat/completions')) {
      llmCalls.push(JSON.parse(body).messages)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'mock', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      for (let i = 0; i < LONG.length; i += 4) {
        res.write(chunk({ content: LONG.slice(i, i + 4) }))
        await sleep(15)
      }
      res.write(chunk({}, 'stop'))
      res.end('data: [DONE]\n\n')
    } else if (req.url.endsWith('/audio/transcriptions')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ text: HEARD }))
    } else {
      res.writeHead(404).end()
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}/v1`

  // What the user says into the microphone, voiced by Waffle so VAD hears real speech.
  const parts = []
  const waffle = new WaffleTTS({ apiKey: key, baseUrl: process.env.ANIWAFFLE_URL, voiceId: 'builtin_voice_040' })
  for await (const { frame } of waffle.synthesize('ちょっと待って、質問があるの。')) parts.push(frame.data.slice())
  speech = Int16Array.from(parts.flatMap((p) => [...p]))
})

after(() => server?.close())

const config = (mode, withAsr) => ({
  mode,
  aniwaffle: { apiKey: key, baseUrl: process.env.ANIWAFFLE_URL, voiceId: 'builtin_voice_051', model: 'waffle:0.1-flash-preview' },
  llm: { provider: 'custom', apiKey: 'test', model: 'mock', baseURL: base },
  ...(withAsr ? { asr: { provider: 'openai', apiKey: 'test', model: 'whisper-1', baseURL: base } } : {}),
})

/** The character window: plays each segment in real time and reports how much played. */
function fakeWindow() {
  const w = { events: [], segs: new Map(), text: '', agent: null }
  w.send = (channel, payload) => {
    const t = performance.now()
    w.events.push({ channel, t, payload: channel === 'audio:frame' ? payload.seg : payload })
    if (channel === 'audio:frame') {
      let seg = w.segs.get(payload.seg)
      if (!seg) w.segs.set(payload.seg, seg = { start: t, ms: 0, done: false })
      seg.ms += payload.pcm.length / payload.channels / 48
    } else if (channel === 'audio:flush') {
      const seg = w.segs.get(payload.seg)
      seg.timer = setTimeout(() => {
        seg.done = true
        w.agent.played({ seg: payload.seg, ms: seg.ms, interrupted: false })
      }, Math.max(0, seg.start + seg.ms - t))
    } else if (channel === 'audio:clear') {
      for (const [id, seg] of w.segs) {
        if (seg.done) continue
        clearTimeout(seg.timer)
        seg.done = true
        w.agent.played({ seg: id, ms: Math.min(t - seg.start, seg.ms), interrupted: true })
      }
    } else if (channel === 'agent:text') {
      w.text += payload
    }
  }
  w.first = (channel, since = 0) => w.events.find((e) => e.channel === channel && e.t >= since)
  w.allDone = () => w.segs.size > 0 && [...w.segs.values()].every((s) => s.done)
  return w
}

/** A microphone: 20 ms frames in real time, silence unless speech is queued. */
function microphone(agent) {
  const queue = []
  const timer = setInterval(() => agent.mic(queue.shift() ?? new Int16Array(960)), 20)
  return {
    speak(pcm) { for (let i = 0; i < pcm.length; i += 960) queue.push(Int16Array.from({ length: 960 }, (_, j) => pcm[i + j] ?? 0)) },
    get busy() { return queue.length > 0 },
    stop() { clearInterval(timer) },
  }
}

const lastAssistant = (agent) => agent.session.history.items.filter((i) => i.role === 'assistant').at(-1)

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
    assert.equal(reply.interrupted, false)
    assert.match(reply.textContent, /いちごのタルト/)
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
    const sent = llmCalls.at(-1)
    assert.equal(sent.at(-1).content, 'ストップ！')
    const kept = sent.at(-2)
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
    mic.speak(new Int16Array(48000 * 0.3))
    await until(() => !mic.busy, 10000, 'speech to be sent')
    agent.ptt(false)
    const heard = await until(() => w.events.find((e) => e.channel === 'user:text' && e.payload.final), 10000, 'final transcript')
    // The mock ASR answers HEARD for every stretch of speech VAD hands it; there can be two.
    assert.ok(heard.payload.text.startsWith(HEARD))
    await until(() => llmCalls.length > callsBefore, 10000, 'LLM call')
    assert.ok(llmCalls.at(-1).at(-1).content.startsWith(HEARD))
    await until(() => w.first('audio:frame', heard.t), 15000, 'reply audio')
  } finally {
    mic.stop()
    await agent.close()
  }
})

test('call mode with Soniox: her own voice does not cut her off, the user\'s words do', { skip }, async () => {
  // A stand-in for Soniox: it records what the app sends and only hears words when told to.
  const soniox = { config: null, agentText: [], words: false }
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
  const agent = w.agent = await createAgent({ ...config('call'), asr: { provider: 'soniox', apiKey: 'test', baseURL: `ws://127.0.0.1:${wss.address().port}` } }, w.send)
  const mic = microphone(agent)
  try {
    agent.say('ねえ')
    await until(() => w.first('audio:frame'), 15000, 'first audio')
    await until(() => soniox.config, 5000, 'Soniox config')
    assert.equal(soniox.config.model, 'stt-rt-v6')
    assert.equal(soniox.config.enable_agent_text_input, true)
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
    await until(() => soniox.agentText.at(-1).end_of_segment === true, 3000, 'end of her segment')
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
    const sent = await until(() => llmCalls.at(-1).at(-1).content.startsWith(HEARD) && llmCalls.at(-1), 10000, 'reply to what the user said')
    const kept = sent.at(-2)
    console.log(`after barge-in the LLM got: ${JSON.stringify(sent.slice(1).map((m) => [m.role, m.content]))}`)
    assert.equal(kept.role, 'assistant')
    assert.ok(kept.content.length > 5 && kept.content.length < LONG.length / 2)
  } finally {
    mic.stop()
    await agent.close()
  }
})
