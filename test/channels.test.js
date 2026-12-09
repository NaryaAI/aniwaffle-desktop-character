// Every channel a page uses must be let through by the preload bridge, or it is silently dropped.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

const preload = fs.readFileSync(new URL('../src/preload.cjs', import.meta.url), 'utf8')
const list = (name) => JSON.parse(preload.match(new RegExp(`const ${name} = (\\[.*?\\])`))[1].replaceAll("'", '"'))
const allowed = { on: list('ON'), send: list('SEND'), invoke: list('INVOKE') }

test('the preload lets through every channel the pages use', () => {
  const dir = new URL('../src/renderer/', import.meta.url)
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const code = fs.readFileSync(new URL(file, dir), 'utf8')
    for (const [, kind, channel] of code.matchAll(/\bapi\.(on|send|invoke)\('([^']+)'/g)) {
      assert.ok(allowed[kind].includes(channel), `${file}: api.${kind}('${channel}') is not in the preload's list`)
    }
  }
})
