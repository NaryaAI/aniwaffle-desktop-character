// Character packs live under assets/characters/<id>/. Each folder needs neutral.webp and layers.json,
// plus an optional character.json (display name, default voice, default persona) and optional clips/clips.json.
import fs from 'node:fs'
import path from 'node:path'
import type { CharacterInfo } from '../shared/ipc.ts'

export const DEFAULT_VOICE_ID = 'builtin_voice_051'
const BUILTIN_ORDER = ['lumi', 'yukino']

function titleCase(id: string): string {
  return id
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ') || id
}

function fallbackPersona(name: string): string {
  return `You are ${name}, a friendly desktop companion living on the user's desktop.\nWhatever language the user speaks, reply in casual spoken Japanese, short (1 to 3 sentences).`
}

export function listCharacters(rootDir: string): CharacterInfo[] {
  const dir = path.join(rootDir, 'assets', 'characters')
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }

  const out: CharacterInfo[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const id = entry.name
    const charDir = path.join(dir, id)
    if (!fs.existsSync(path.join(charDir, 'neutral.webp')) || !fs.existsSync(path.join(charDir, 'layers.json'))) continue

    let meta: Partial<CharacterInfo> = {}
    try {
      meta = JSON.parse(fs.readFileSync(path.join(charDir, 'character.json'), 'utf8'))
    } catch {}

    let hasClips = false
    try {
      const clips = JSON.parse(fs.readFileSync(path.join(charDir, 'clips', 'clips.json'), 'utf8'))
      hasClips = typeof clips === 'object' && clips !== null && Object.keys(clips).length > 0
    } catch {}

    const name = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : titleCase(id)
    const defaultVoiceId = typeof meta.defaultVoiceId === 'string' && meta.defaultVoiceId.trim() ? meta.defaultVoiceId.trim() : DEFAULT_VOICE_ID
    const defaultPersona = typeof meta.defaultPersona === 'string' && meta.defaultPersona.trim()
      ? meta.defaultPersona.trim()
      : fallbackPersona(name)

    out.push({ id, name, defaultVoiceId, defaultPersona, hasClips })
  }

  out.sort((a, b) => {
    const ai = BUILTIN_ORDER.indexOf(a.id)
    const bi = BUILTIN_ORDER.indexOf(b.id)
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
    return a.name.localeCompare(b.name)
  })
  return out
}

export function findCharacter(characters: CharacterInfo[], id: string | undefined, fallbackDefaultPersona = ''): CharacterInfo {
  const found = (id ? characters.find((c) => c.id === id) : undefined) ?? characters[0]
  if (found) return found
  return {
    id: 'lumi',
    name: 'Lumi',
    defaultVoiceId: DEFAULT_VOICE_ID,
    defaultPersona: fallbackDefaultPersona || fallbackPersona('Lumi'),
    hasClips: false,
  }
}
