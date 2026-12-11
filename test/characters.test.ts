import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { findCharacter, listCharacters } from '../src/main/characters.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('built-in character packs (lumi and yukino) are discovered with valid assets', () => {
  const chars = listCharacters(root)
  assert.deepEqual(chars.slice(0, 2).map((c) => c.id), ['lumi', 'yukino'])

  const lumi = chars.find((c) => c.id === 'lumi')!
  assert.equal(lumi.name, 'Lumi')
  assert.equal(lumi.hasClips, true)
  assert.ok(lumi.defaultPersona.includes('Lumi'))

  const yukino = chars.find((c) => c.id === 'yukino')!
  assert.equal(yukino.name, 'Yukino')
  assert.equal(yukino.hasClips, false)
  assert.ok(yukino.defaultPersona.includes('Yukino'))

  for (const c of chars) {
    const dir = path.join(root, 'assets', 'characters', c.id)
    assert.ok(fs.existsSync(path.join(dir, 'neutral.webp')), `${c.id}: neutral.webp missing`)
    assert.ok(fs.existsSync(path.join(dir, 'avatar.png')), `${c.id}: avatar.png missing`)
    assert.ok(fs.existsSync(path.join(dir, 'tray.png')), `${c.id}: tray.png missing`)
    const layers = JSON.parse(fs.readFileSync(path.join(dir, 'layers.json'), 'utf8')) as Record<string, number[]>
    assert.deepEqual(layers.size, [970, 1280], `${c.id}: size should be [970, 1280]`)
    for (const [key, box] of Object.entries(layers)) {
      if (key === 'size') continue
      assert.equal(box.length, 4, `${c.id}:${key} box`)
      assert.ok(fs.existsSync(path.join(dir, `${key}.webp`)), `${c.id}: ${key}.webp missing`)
    }
  }
})

test('listCharacters handles minimal single-image custom packs and missing character.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'char-packs-'))
  try {
    const dir = path.join(tmp, 'assets', 'characters', 'my-oc')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'neutral.webp'), 'stub')
    fs.writeFileSync(path.join(dir, 'layers.json'), JSON.stringify({ size: [970, 1280] }))

    const chars = listCharacters(tmp)
    assert.equal(chars.length, 1)
    assert.equal(chars[0].id, 'my-oc')
    assert.equal(chars[0].name, 'My Oc')
    assert.equal(chars[0].hasClips, false)
    assert.equal(findCharacter(chars, 'unknown-id').id, 'my-oc')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
