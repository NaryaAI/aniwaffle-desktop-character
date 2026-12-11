import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { publishUpdateFeed } from '../.github/scripts/publish-update-feed.ts'

const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function sha512(data: Buffer): string {
  return createHash('sha512').update(data).digest('base64')
}

function makeTempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'aw-feed-'))
  dirs.push(dir)
  return dir
}

describe('publishUpdateFeed (macOS & Windows)', () => {
  test('publishes Windows latest.yml, EXE, and blockmap to GCS bucket', async () => {
    const dir = makeTempDir()
    const exeName = 'aniwaffle-desktop-character-0.2.4-x64.exe'
    const exeBytes = Buffer.from('fake-signed-nsis-installer')
    const blockmapBytes = Buffer.from('fake-blockmap')
    writeFileSync(path.join(dir, exeName), exeBytes)
    writeFileSync(path.join(dir, `${exeName}.blockmap`), blockmapBytes)
    const manifest = [
      'version: 0.2.4',
      'files:',
      `  - url: ${exeName}`,
      `    sha512: ${sha512(exeBytes)}`,
      `    size: ${exeBytes.length}`,
      `path: ${exeName}`,
      `sha512: ${sha512(exeBytes)}`,
      "releaseDate: '2026-12-11T00:00:00.000Z'",
    ].join('\n')
    writeFileSync(path.join(dir, 'latest.yml'), manifest)

    const uploaded: string[] = []
    const res = await publishUpdateFeed(
      { releaseDir: dir, bucket: 'aniwaffle-desktop-character-releases', manifestName: 'latest.yml', expectedVersion: '0.2.4' },
      {
        run: (args) => {
          if (args[1] === 'objects' && args[2] === 'describe') throw new Error('404 matched no objects')
          if (args[1] === 'cp') {
            uploaded.push(args[args.length - 1]!)
            return ''
          }
          throw new Error(`unexpected gcloud call: ${args.join(' ')}`)
        },
        log: () => {},
      },
    )

    assert.deepEqual(res, { published: true, version: '0.2.4' })
    assert.deepEqual(uploaded, [
      `gs://aniwaffle-desktop-character-releases/${exeName}`,
      `gs://aniwaffle-desktop-character-releases/${exeName}.blockmap`,
      'gs://aniwaffle-desktop-character-releases/latest.yml',
    ])
  })

  test('publishes macOS latest-mac.yml with ZIP, DMG, and blockmaps', async () => {
    const dir = makeTempDir()
    const zipName = 'aniwaffle-desktop-character-0.2.4-arm64.zip'
    const dmgName = 'aniwaffle-desktop-character-0.2.4-arm64.dmg'
    const zipBytes = Buffer.from('fake-mac-zip')
    const dmgBytes = Buffer.from('fake-mac-dmg')
    writeFileSync(path.join(dir, zipName), zipBytes)
    writeFileSync(path.join(dir, dmgName), dmgBytes)
    writeFileSync(path.join(dir, `${zipName}.blockmap`), Buffer.from('bm'))
    const manifest = [
      'version: 0.2.4',
      'files:',
      `  - url: ${zipName}`,
      `    sha512: ${sha512(zipBytes)}`,
      `    size: ${zipBytes.length}`,
      `  - url: ${dmgName}`,
      `    sha512: ${sha512(dmgBytes)}`,
      `    size: ${dmgBytes.length}`,
      `path: ${zipName}`,
      `sha512: ${sha512(zipBytes)}`,
    ].join('\n')
    writeFileSync(path.join(dir, 'latest-mac.yml'), manifest)

    const uploaded: string[] = []
    const res = await publishUpdateFeed(
      { releaseDir: dir, bucket: 'aniwaffle-desktop-character-releases', manifestName: 'latest-mac.yml', expectedVersion: '0.2.4' },
      {
        run: (args) => {
          if (args[1] === 'objects' && args[2] === 'describe') throw new Error('404 matched no objects')
          if (args[1] === 'cp') {
            uploaded.push(args[args.length - 1]!)
            return ''
          }
          throw new Error(`unexpected gcloud call: ${args.join(' ')}`)
        },
        log: () => {},
      },
    )

    assert.deepEqual(res, { published: true, version: '0.2.4' })
    assert.equal(uploaded[uploaded.length - 1], 'gs://aniwaffle-desktop-character-releases/latest-mac.yml')
    assert.ok(uploaded.includes(`gs://aniwaffle-desktop-character-releases/${zipName}`))
    assert.ok(uploaded.includes(`gs://aniwaffle-desktop-character-releases/${dmgName}`))
  })

  test('rejects unsupported feed manifest names', async () => {
    const dir = makeTempDir()
    await assert.rejects(
      () => publishUpdateFeed(
        { releaseDir: dir, bucket: 'aniwaffle-desktop-character-releases', manifestName: 'latest-linux.yml', expectedVersion: '0.2.4' },
        { run: () => '', log: () => {} },
      ),
      /Unsupported feed manifest/,
    )
  })
})
