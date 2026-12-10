// Real request to Aniwaffle (ANIWAFFLE_URL picks another server):
//   ANIWAFFLE_API_KEY=… node --test test/
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { initializeLogger } from '@livekit/agents'
import { WaffleTTS, openSpans, spokenText } from '../src/main/waffle-tts.ts'

initializeLogger({ pretty: false, level: 'warn' })
const key = process.env.ANIWAFFLE_API_KEY

test('tag helpers', () => {
  assert.equal(openSpans('<happy>やった'), 1)
  assert.equal(openSpans('<happy>やった！</happy>'), 0)
  assert.equal(spokenText('<happy>やった！[laughing]</happy>'), 'やった！')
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
