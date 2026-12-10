import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pickLanguage, STRINGS, translator } from '../src/shared/i18n.js'

test('English and Japanese have the same keys and the same {names}', () => {
  assert.deepEqual(Object.keys(STRINGS.ja).sort(), Object.keys(STRINGS.en).sort())
  const names = (text) => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const key of Object.keys(STRINGS.en)) assert.deepEqual(names(STRINGS.ja[key]), names(STRINGS.en[key]), key)
})

test('every key the code uses exists', () => {
  const files = ['src/main/main.js', 'src/main/agent.js', 'src/renderer/character.js', 'src/renderer/character.html', 'src/renderer/settings.js', 'src/renderer/settings.html']
  const used = new Set()
  for (const file of files) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
    for (const [, key] of text.matchAll(/\bt\('([\w.:-]+)'/g)) used.add(key)
    for (const [, key] of text.matchAll(/data-t(?:-\w+)?="([\w.:-]+)"/g)) used.add(key)
    for (const [, key] of text.matchAll(/'((?:missing|bar|update|tray|dialog|error|voices|key)\.\w+)'/g)) used.add(key)
  }
  assert.ok(used.size > 60, `found only ${used.size}`)
  for (const key of used) assert.ok(key in STRINGS.en, key)
})

test('t fills names and falls back to English, then to the key', () => {
  assert.equal(translator('ja')('tray.version', { version: '0.1.0' }), 'バージョン 0.1.0')
  assert.equal(translator('xx')('save'), 'Save')
  assert.equal(translator('ja')('no.such.key'), 'no.such.key')
})

test('the first language follows the system; a saved one wins', () => {
  assert.equal(pickLanguage(undefined, 'ja-JP'), 'ja')
  assert.equal(pickLanguage(undefined, 'zh-Hans-CN'), 'en')
  assert.equal(pickLanguage(undefined, undefined), 'en')
  assert.equal(pickLanguage('en', 'ja-JP'), 'en')
  assert.equal(pickLanguage('constructor', 'ja-JP'), 'ja')
})
