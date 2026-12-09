// Real request to Aniwaffle. Run with a dev key:
//   ANIWAFFLE_API_KEY=… ANIWAFFLE_URL=https://dev.aniwaffle.com node --test test/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { initializeLogger } from '@livekit/agents'
import { WaffleTTS, openSpans, spokenText } from '../src/main/waffle-tts.js'

initializeLogger({ pretty: false, level: 'warn' })
const key = process.env.ANIWAFFLE_API_KEY

test('tag helpers', () => {
  assert.equal(openSpans('<happy>やった'), 1)
  assert.equal(openSpans('<happy>やった！</happy>'), 0)
  assert.equal(spokenText('<happy>やった！[laughing]</happy>'), 'やった！')
})

for (const warm of [false, true]) test(`streams 48 kHz audio for LLM-style deltas${warm ? ', prewarmed' : ''}`, { skip: !key && 'needs ANIWAFFLE_API_KEY' }, async () => {
  const waffle = new WaffleTTS({ apiKey: key, baseUrl: process.env.ANIWAFFLE_URL, voiceId: 'builtin_voice_051' })
  if (warm) {
    waffle.prewarm()
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  const stream = waffle.stream()
  const started = performance.now()
  for (const delta of ['<happy>こん', 'にちは！</happy>', 'わたし、', 'ルミだよ。']) stream.pushText(delta)
  stream.endInput()
  let first, samples = 0, finals = 0
  for await (const ev of stream) {
    if (typeof ev === 'symbol') break
    first ??= performance.now() - started
    assert.equal(ev.frame.sampleRate, 48000)
    samples += ev.frame.samplesPerChannel
    if (ev.final) finals++
  }
  console.log(`first audio ${Math.round(first)} ms, ${(samples / 48000).toFixed(2)} s of audio`)
  assert.ok(samples / 48000 > 1, 'at least a second of speech')
  assert.equal(finals, 1)
})
