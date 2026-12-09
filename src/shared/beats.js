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

function beats(word) {
  let n = 0
  for (const ch of word) n += HAN.test(ch) ? 2 : SMALL.test(ch) ? 0 : KANA.test(ch) ? 1 : 0
  return n || Math.max(1, word.match(/[aeiouy]+/gi)?.length ?? 1)
}

/** The start of `text` that takes at most `seconds` to say (tags kept, cut after a whole word). */
export function cutAt(text, seconds) {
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

/** The words without Waffle tags (also drops a tag still being written at the end). */
export const spokenText = (text) => text.replace(TAGS, '').replace(/<[^>]*$|\[[a-z]*$/, '')
