// Real request to Aniwaffle (ANIWAFFLE_URL picks another server):
//   ANIWAFFLE_API_KEY=… node --test test/
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { initializeLogger } from '@livekit/agents'
import { PcmFrames, WaffleTTS, openSpans, spokenText } from '../src/main/waffle-tts.ts'
import { waffleTagRules } from '../src/main/agent.ts'

initializeLogger({ pretty: false, level: 'warn' })
const key = process.env.ANIWAFFLE_API_KEY

test('tag helpers', () => {
  assert.equal(openSpans('<happy>やった'), 1)
  assert.equal(openSpans('<happy>やった！</happy>'), 0)
  assert.equal(openSpans('<left:near><whispering>ひみつ'), 2)
  assert.equal(openSpans('<left:near><whispering>ひみつ</whispering></left:near>'), 0)
  assert.equal(spokenText('<happy>やった！[laughing]</happy>'), 'やった！')
  assert.equal(spokenText('<left:near><whispering>ひみつだよ</whispering></left:near>'), 'ひみつだよ')
})

test('waffleTagRules includes position tags only when stereo is enabled', () => {
  const mono = waffleTagRules({ stereo: false })
  const stereo = waffleTagRules({ stereo: true })
  assert.doesNotMatch(mono, /<left:near>/)
  assert.match(stereo, /<left:near> <left:far> <right:near> <right:far> <center>/)
  assert.match(stereo, /Nest from outside in: position, emotion, tone, sound/)
})

test('PcmFrames preserves stereo channels and computes accurate samplesPerChannel', () => {
  const framer = new PcmFrames(48000, 2, 960)
  // 1000 stereo sample frames = 2000 Int16 values = 4000 bytes (1 full 960-sample frame + 40 leftover)
  const pcm = new Int16Array(2000)
  for (let i = 0; i < 1000; i++) {
    pcm[i * 2] = 1234 // L
    pcm[i * 2 + 1] = -5678 // R
  }
  const raw = new Uint8Array(pcm.buffer)
  const full = framer.write(raw.subarray(0, 1500)).concat(framer.write(raw.subarray(1500)))
  assert.equal(full.length, 1)
  assert.equal(full[0].channels, 2)
  assert.equal(full[0].samplesPerChannel, 960)
  assert.equal(full[0].data.length, 1920)
  assert.equal(full[0].data[0], 1234)
  assert.equal(full[0].data[1], -5678)

  const tail = framer.flush()
  assert.equal(tail.length, 1)
  assert.equal(tail[0].channels, 2)
  assert.equal(tail[0].samplesPerChannel, 40)
  assert.equal(tail[0].data.length, 80)
  assert.equal(tail[0].data[0], 1234)
  assert.equal(tail[0].data[1], -5678)
})

for (const warm of [false, true]) test(`streams 48 kHz audio for LLM-style deltas${warm ? ', prewarmed' : ''}`, { skip: !key && 'needs ANIWAFFLE_API_KEY' }, async () => {
  const waffle = new WaffleTTS({ apiKey: key!, baseUrl: process.env.ANIWAFFLE_URL, voiceId: 'builtin_voice_051' })
  if (warm) {
    waffle.prewarm()
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  const stream = waffle.stream()
  const started = performance.now()
  for (const delta of ['<happy>こん', 'にちは！</happy>', 'わたし、', 'ルミだよ。']) stream.pushText(delta)
  stream.endInput()
  let first: number | undefined, samples = 0, finals = 0
  for await (const ev of stream) {
    if (typeof ev === 'symbol') break
    first ??= performance.now() - started
    assert.equal(ev.frame.sampleRate, 48000)
    samples += ev.frame.samplesPerChannel
    if (ev.final) finals++
  }
  console.log(`first audio ${Math.round(first ?? NaN)} ms, ${(samples / 48000).toFixed(2)} s of audio`)
  assert.ok(samples / 48000 > 1, 'at least a second of speech')
  assert.equal(finals, 1)
})

test('flushes each sentence as the filtered LLM text arrives', async () => {
  const { WebSocketServer } = await import('ws')
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((resolve) => server.once('listening', resolve))
  const events: string[] = []
  let userAgent: string | undefined
  server.on('connection', (ws, req) => {
    userAgent = req.headers['user-agent']
    ws.on('message', (data) => {
      const event = JSON.parse(String(data))
      events.push(event.event === 'text' ? event.text : event.event)
      if (event.event === 'stop') ws.send('{"event":"finish"}')
    })
  })
  // What the session hands the TTS: LLM deltas after LiveKit's default text transforms.
  const { applyTextTransforms } = await import(new URL('./voice/transcription/text_transforms.js', import.meta.resolve('@livekit/agents')).href)
  const reply = '<happy>やっほー！</happy>今日はね、すっごくいい天気なんだよ。えっ！？ほんと？'
  const deltas = new ReadableStream({ start(c) { for (let i = 0; i < reply.length; i += 4) c.enqueue(reply.slice(i, i + 4)); c.close() } })
  const waffle = new WaffleTTS({ apiKey: 'x', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, voiceId: 'v' })

  const stream = waffle.stream()
  for await (const text of applyTextTransforms(deltas, ['filter_markdown', 'filter_emoji'])) stream.pushText(text)
  stream.endInput()
  for await (const ev of stream) if (typeof ev === 'symbol') break
  await waffle.close()
  server.close()
  const said = events.slice(1).join('').split('flush')
  assert.deepEqual(said, ['<happy>やっほー！</happy>', '今日はね、すっごくいい天気なんだよ。', 'えっ！？', 'ほんと？', 'stop'])
  assert.match(userAgent ?? '', /^aniwaffle-desktop-character\/\d+\.\d+\.\d+/)
})

test('stereo stream flushes nested position spans and emits valid 2-channel frames', async () => {
  const { WebSocketServer } = await import('ws')
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((resolve) => server.once('listening', resolve))
  const events: string[] = []
  const stereoChunk = new Int16Array(1920)
  for (let i = 0; i < 960; i++) {
    stereoChunk[i * 2] = 9000
    stereoChunk[i * 2 + 1] = -3000
  }
  server.on('connection', (ws) => {
    ws.on('message', (data) => {
      const event = JSON.parse(String(data))
      events.push(event.event === 'text' ? event.text : event.event)
      if (event.event === 'stop') {
        ws.send(JSON.stringify({ event: 'audio', channels: 2, format: 'pcm_48000', audio: Buffer.from(stereoChunk.buffer).toString('base64') }))
        ws.send('{"event":"finish"}')
      }
    })
  })
  const { applyTextTransforms } = await import(new URL('./voice/transcription/text_transforms.js', import.meta.resolve('@livekit/agents')).href)
  const reply = '<left:near><whispering>ひみつだよ。</whispering></left:near><right:far><happy>やっほー！</happy></right:far>'
  const deltas = new ReadableStream({ start(c) { for (let i = 0; i < reply.length; i += 5) c.enqueue(reply.slice(i, i + 5)); c.close() } })
  const waffle = new WaffleTTS({ apiKey: 'x', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, voiceId: 'v', model: 'waffle:0.1-stereo-preview' })
  const stream = waffle.stream()
  for await (const text of applyTextTransforms(deltas, ['filter_markdown', 'filter_emoji'])) stream.pushText(text)
  stream.endInput()
  const frames = []
  for await (const ev of stream) {
    if (typeof ev === 'symbol') break
    frames.push(ev.frame)
  }
  await waffle.close()
  server.close()
  assert.equal(frames.length, 1)
  assert.equal(frames[0].channels, 2)
  assert.equal(frames[0].samplesPerChannel, 960)
  assert.equal(frames[0].data[0], 9000)
  assert.equal(frames[0].data[1], -3000)
  const said = events.slice(1).join('').split('flush')
  assert.deepEqual(said, ['<left:near><whispering>ひみつだよ。</whispering></left:near>', '<right:far><happy>やっほー！</happy></right:far>', 'stop'])
})

test('audio still on its way when she is interrupted is dropped', async () => {
  const { WebSocketServer } = await import('ws')
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((resolve) => server.once('listening', resolve))
  const audio = JSON.stringify({ event: 'audio', channels: 1, format: 'pcm_48000', audio: Buffer.alloc(9600).toString('base64') })
  server.on('connection', (ws) => ws.once('message', () => {
    for (let i = 0; i < 50; i++) ws.send(audio)
  }))
  const waffle = new WaffleTTS({ apiKey: 'x', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, voiceId: 'v' })
  const stream = waffle.stream()
  stream.pushText('こんにちは。')
  for await (const _ of stream) break
  stream.close()
  await new Promise((resolve) => setTimeout(resolve, 200)) // an uncaught "Queue is closed" here would fail the test
  await waffle.close()
  server.close()
})
