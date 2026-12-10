// How long Lumi takes to say a line, so subtitles follow her voice and an interrupted reply is
// kept only up to where she was cut off. Used by both the main process and the window.
// Kana count one beat, kanji two, other words one per vowel group, Waffle tags none.

/** Waffle's pace, pauses included: 87 beats in 15.7 s of a measured reply. */
export const BEATS_PER_SECOND = 5.5

const TAGS = /<\/?[a-z][a-z:]*>|\[[a-z]+\]/g
const KANA = /[぀-ヿ]/
const SMALL = /[ぁぃぅぇぉゃゅょゎゕゖァィゥェォャュョヮヵヶ]/
const HAN = /[㐀-鿿豈-﫿]/
const segmenter = new Intl.Segmenter('ja', { granularity: 'word' })

function beats(word: string): number {
  let n = 0
  for (const ch of word) n += HAN.test(ch) ? 2 : SMALL.test(ch) ? 0 : KANA.test(ch) ? 1 : 0
  return n || Math.max(1, word.match(/[aeiouy]+/gi)?.length ?? 1)
}

/** The start of `text` that takes at most `seconds` to say (tags kept, cut after a whole word). */
export function cutAt(text: string, seconds: number): string {
  const budget = seconds * BEATS_PER_SECOND
  const masked = text.replace(TAGS, (tag) => ' '.repeat(tag.length))
  let used = 0
  let end = 0
  for (const { segment, index, isWordLike } of segmenter.segment(masked)) {
    if (!isWordLike) continue
    used += beats(segment)
    if (used > budget) return text.slice(0, end)
    end = index + segment.length
  }
  return text
}

/** Seconds she takes to say `text` (tags don't count). */
export function secondsToSay(text: string): number {
  let n = 0
  for (const { segment, isWordLike } of segmenter.segment(text.replace(TAGS, ' '))) if (isWordLike) n += beats(segment)
  return n / BEATS_PER_SECOND
}

/** The words without Waffle tags (also drops a tag still being written at the end). */
export const spokenText = (text: string): string => text.replace(TAGS, '').replace(/<[^>]*$|\[[a-z]*$/, '')

const TAG = /<(\/?)([a-z][a-z:]*)>|\[([a-z]+)\]/g
const BETWEEN_WORDS = /^(?:[^\p{L}\p{N}<[]|<\/?[a-z][a-z:]*>|\[[a-z]+\])*/u

/** `said` plus the punctuation and tags up to the next word: where her voice is (the word being said starts here). */
export const reachedIn = (text: string, said: string): string => said + text.slice(said.length).match(BETWEEN_WORDS)![0]

/**
 * What she is acting once `said` (the start of `text` that cutAt gives) is spoken: the Waffle spans she is inside,
 * innermost last, and every [sound] so far. Tags between `said` and the next word count as reached: a span opens
 * as its first word starts, closes as its last word ends, and a sound is heard before the next word.
 */
export function actingAt(text: string, said: string): { spans: string[]; sounds: string[] } {
  const reached = reachedIn(text, said)
  const spans: string[] = []
  const sounds: string[] = []

  for (const [, close, span, sound] of reached.matchAll(TAG)) {
    if (sound) sounds.push(sound)
    else if (!close) spans.push(span)
    else if (spans.includes(span)) spans.splice(spans.lastIndexOf(span), 1)
  }
  return { spans, sounds }
}
