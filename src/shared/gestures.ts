// Which gesture (assets/characters/<id>/clips, scripts/build-clips.py) a character makes while talking.
// Each gesture starts and ends in her rest pose, so one follows another; the window picks the next one
// for the sentence she is saying when the last one ends.
import { spokenText } from './beats.ts'

// A sentence ends at 。！？!?… or a line break, with the closing tags and quotes right after it. A [sound] right after
// it starts the next sentence: it is heard just before that one's first word.
const END = /[。！？!?…\n]+(?:\s*(?:<\/[a-z][a-z:]*>|[」』"'）)]))*/gu

/** The reply cut into sentences, [{ start, end, text }] over the raw text (tags kept); the last may be unfinished. */
export interface Sentence { start: number; end: number; text: string }

export function sentences(raw: string): Sentence[] {
  const out: Sentence[] = []
  let start = 0
  for (const m of raw.matchAll(END)) {
    const end = m.index + m[0].length
    out.push({ start, end, text: raw.slice(start, end) })
    start = end
  }
  if (start < raw.length) out.push({ start, end: raw.length, text: raw.slice(start) })
  return out.filter((s) => spokenText(s.text).trim())
}

// The first rule a sentence matches gives its gesture (Japanese, English, Chinese).
const RULES: [string, RegExp][] = [
  ['bye', /またね|また明日|バイバイ|じゃあね|おやすみ|さようなら|\bbye\b|see you|good ?night|再见|拜拜|晚安|回头见/i],
  ['hello', /やっほ|こんにちは|こんばんは|おはよう|はじめまして|おかえり|\b(?:hi|hello|hey)\b|你好|嗨|早上好|晚上好/i],
  ['startle', /\[gasping\]|<shouting>[^]*<surprised>|<surprised>[^]*<shouting>/], // jolts, blank white eyes, cups her ear
  ['listen', /<surprised>/], // blinks in surprise, cups her ear
  ['ask', /[？?][\s」』"'）)]*(?:<\/[a-z][a-z:]*>\s*)*$/], // leans in, head tilted
  ['me', /わたし|私|あたし|\bI(?:'m|'ll|'ve)?\b|我/], // palm on her chest
  ['cheer', /<happy>|[！!]/], // small fist pump
]
/** Said once: she waves. A plain gesture ends at most a second into one of these (the wave comes right after). */
export const WAVES = new Set(['hello', 'bye'])
/** For sentences no rule matches, in turn. */
export const PLAIN = ['nod', 'point', 'onemore', 'size']

export const gestureFor = (text: string): string | null => RULES.find(([, rule]) => rule.test(text))?.[0] ?? null

/**
 * The gesture to start now, or null to stay still for the moment.
 * text: the sentence she is saying. recent: gestures so far, oldest first. waveIn: seconds until a later sentence
 * of this reply that waves. seconds: each gesture's length.
 */
export function pickGesture({ text, recent = [], waveIn = Infinity, seconds = {} }: {
  text: string; recent?: string[]; waveIn?: number; seconds?: Record<string, number>
}): string | null {
  const fits = (g: string) => WAVES.has(g) || (seconds[g] ?? 0) <= waveIn + 1
  const own = gestureFor(text)
  if (own && !recent.slice(WAVES.has(own) ? -1 : -2).includes(own) && fits(own)) return own
  return PLAIN.find((g) => !recent.slice(-3).includes(g) && fits(g)) ?? PLAIN.find((g) => g !== recent.at(-1) && fits(g)) ?? null
}
