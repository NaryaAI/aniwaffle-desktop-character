import assert from 'node:assert/strict'
import { test } from 'node:test'
import { secondsToSay } from '../src/shared/beats.js'
import { gestureFor, pickGesture, PLAIN, sentences } from '../src/shared/gestures.js'

test('a reply is cut into sentences, closing tags staying with their sentence', () => {
  const raw = '<happy>やっほー、ルミだよ！</happy>今日はね、いいこと教えてあげる。ねえ、聞きたいでしょ？またね'
  assert.deepEqual(sentences(raw).map((s) => s.text), ['<happy>やっほー、ルミだよ！</happy>', '今日はね、いいこと教えてあげる。', 'ねえ、聞きたいでしょ？', 'またね'])
  const [, second] = sentences(raw)
  assert.equal(raw.slice(second.start, second.end), second.text)
  assert.deepEqual(sentences('<happy></happy>'), [])
  assert.deepEqual(sentences('いい天気だね。[gasping]えっ！').map((s) => s.text), ['いい天気だね。', '[gasping]えっ！'])
})

test('each sentence gets the gesture its words call for', () => {
  assert.equal(gestureFor('<happy>またね！</happy>'), 'bye')
  assert.equal(gestureFor('やっほー、ルミだよ！'), 'hello')
  assert.equal(gestureFor('Hi there.'), 'hello')
  assert.equal(gestureFor('<surprised>えっ、ほんとに？</surprised>'), 'listen')
  assert.equal(gestureFor('[gasping]えっ！'), 'startle')
  assert.equal(gestureFor('<shouting><surprised>うそっ！</surprised></shouting>'), 'startle')
  assert.equal(gestureFor('<surprised><shouting>うそっ！</shouting></surprised>'), 'startle')
  assert.equal(gestureFor('ねえ、聞きたいでしょ？'), 'ask')
  assert.equal(gestureFor('<happy>いいでしょ？</happy>'), 'ask')
  assert.equal(gestureFor('わたしが紹介するね。'), 'me')
  assert.equal(gestureFor('なんとね、増えたんだ！'), 'cheer')
  assert.equal(gestureFor('今日はいい天気だね。'), null)
})

test('plain gestures take turns and a gesture is not repeated right away', () => {
  assert.equal(pickGesture({ text: '今日はね。' }), PLAIN[0])
  assert.equal(pickGesture({ text: '今日はね。', recent: ['nod', 'point'] }), 'onemore')
  assert.equal(pickGesture({ text: 'すごい！', recent: ['cheer'] }), 'nod')
  assert.equal(pickGesture({ text: 'またね！', recent: ['cheer', 'bye'] }), 'nod')
})

test('a plain gesture that would run into a wave is skipped for a shorter one, or none', () => {
  const seconds = { nod: 2.6, point: 3.1, onemore: 3.6, size: 6.2, cheer: 3.6 }
  assert.equal(pickGesture({ text: '今日はね。', waveIn: 2.5, seconds }), 'nod')
  assert.equal(pickGesture({ text: '今日はね。', recent: ['nod'], waveIn: 2.9, seconds }), 'point')
  assert.equal(pickGesture({ text: '今日はね。', waveIn: 1, seconds }), null)
  assert.equal(pickGesture({ text: 'またね！', waveIn: 0, seconds }), 'bye')
})

test('seconds to say a line follow her pace and ignore tags', () => {
  assert.ok(Math.abs(secondsToSay('<happy>やっほー</happy>') - secondsToSay('やっほー')) < 1e-9)
  assert.ok(secondsToSay('今日はね、いいこと教えてあげる。') > 2)
})
