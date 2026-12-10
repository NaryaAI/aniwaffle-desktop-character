import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actingAt, cutAt, reachedIn } from '../src/shared/beats.ts'

test('acting follows the words she has said', () => {
  const text = 'ねえ、<surprised>えっ、ほんと？</surprised>[laughing]<happy>やった！</happy>'
  const at = (said: string) => actingAt(text, said)

  assert.deepEqual(at(''), { spans: [], sounds: [] })
  assert.deepEqual(at('ねえ'), { spans: ['surprised'], sounds: [] }) // the span opens as its first word starts
  assert.deepEqual(at('ねえ、<surprised>えっ'), { spans: ['surprised'], sounds: [] })
  assert.deepEqual(at('ねえ、<surprised>えっ、ほんと'), { spans: ['happy'], sounds: ['laughing'] }) // closed, laughed, next span
  assert.deepEqual(at(text), { spans: [], sounds: ['laughing'] })
  assert.deepEqual(actingAt('<happy><whispering>ね', '<happy><whispering>ね'), { spans: ['happy', 'whispering'], sounds: [] })
  assert.deepEqual(actingAt('ね<surpr', 'ね'), { spans: [], sounds: [] }) // a tag still being written is not reached
  assert.deepEqual(actingAt(text, cutAt(text, 0.5)).spans, ['surprised'])
})

test('where her voice is: the tags and punctuation after the last finished word count as reached', () => {
  assert.equal(reachedIn('今日はね。<happy>やったー！</happy>', '今日はね'), '今日はね。<happy>')
  assert.equal(reachedIn('やったー！すごい', 'やったー'), 'やったー！')
})
