import { actingAt, cutAt, reachedIn, secondsToSay, spokenText } from '../shared/beats.ts'
import { gestureFor, pickGesture, sentences, WAVES, type Sentence } from '../shared/gestures.ts'
import { translatePage, translator } from '../shared/i18n.ts'
import type { Status } from '../shared/ipc.ts'

type Timer = ReturnType<typeof setTimeout>
/** What she is acting at her voice: actingAt's spans and sounds, and whether the sentence ends in ！ */
interface Acting { spans: string[]; sounds: string[]; exclaims: boolean }
interface Reply {
  raw: string
  /** when her voice for it starts (AudioContext time), once it does */
  from: number | null
  cut: boolean
  done: boolean
  doneAt: number
  told: number
  ended: boolean
  /** starts of the sentences she waved for */
  waved: Set<number>
}
/** One voice segment from the main process, scheduled on `out` from start to end. */
interface Seg { start: number; end: number; sources: Set<AudioBufferSourceNode>; flushed: boolean; reply: Reply }
/** Per gesture clip (clips.json): face matrix (canvas → clip pixels) and brightness, per frame. */
interface Clip { frames: number; fps: number; face: number[][]; gain: number[] }

const api = window.api
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const stage = $('stage')
const charId = new URLSearchParams(location.search).get('character') || 'lumi'
const charDir = `../../assets/characters/${encodeURIComponent(charId)}`
let status: Status = { missing: [], hasAsr: false, mode: 'ptt', ready: false, lang: 'en', character: charId, characterName: charId }
let t = translator('en') // the app's language comes with each status (Settings: EN | 日本語)
const newReply = (): Reply => ({ raw: '', from: null, cut: false, done: false, doneAt: 0, told: 0, ended: false, waved: new Set() })
let reply = newReply() // the reply being spoken; told/ended: see tell(); waved: sentences she waved for

// ---------- Character pack: one base image + optional pixel-aligned layers (mouths & expressions) ----------

const layers: Record<string, number[]> = await (await fetch(`${charDir}/layers.json`)).json()
const [W, H] = layers.size ?? [970, 1280]
const FACES = ['proud', 'surprised', 'laugh', 'sparkle', 'startled']
$<HTMLImageElement>('base').src = `${charDir}/neutral.webp`
for (const name of ['mouth-open', 'smile-open', ...FACES]) {
  const box = layers[name]
  const el = $<HTMLImageElement>(name)
  const faceEl = $<HTMLImageElement>(`face-${name}`)
  if (!box) {
    el.hidden = true
    faceEl.hidden = true
    continue
  }
  const [x0, y0, x1, y1] = box
  el.src = `${charDir}/${name}.webp`
  Object.assign(el.style, { left: `${(x0 / W) * 100}%`, top: `${(y0 / H) * 100}%`, width: `${((x1 - x0) / W) * 100}%` })
  faceEl.src = `${charDir}/${name}.webp`
  Object.assign(faceEl.style, { width: `${x1 - x0}px`, height: `${y1 - y0}px` })
}

/** A layer on the stills and its copy on a gesture's face (see placeFace). */
function showLayer(name: string, on: boolean, onFace = on) {
  if (!layers[name]) return
  $(name).style.opacity = on ? '1' : '0'
  $(`face-${name}`).style.opacity = onFace ? '1' : '0'
}

// Mouth by loudness: closed (base) / half (mouth-open) / wide (smile-open).
const HALF = 0.035
const WIDE = 0.11
let mouth: 'closed' | 'half' | 'wide' = 'closed'
let mouthAt = 0
function setMouth(next: typeof mouth) {
  const now = performance.now()
  if (next === mouth || now - mouthAt < 70) return
  mouth = next
  mouthAt = now
  const hasHalf = Boolean(layers['mouth-open'])
  const hasWide = Boolean(layers['smile-open'])
  showLayer('mouth-open', next === 'half' || (next === 'wide' && !hasWide && hasHalf))
  showLayer('smile-open', next === 'wide' && hasWide)
}

// Eyes: her usual ones (base) or a tag face from FACES, which holds. A blink closes her usual eyes (proud's).
let eyes: string | null = null
let blinking = false
function showEyes() { // on a gesture's face only the tag face: the clip blinks by itself
  const activeEyes = eyes && layers[eyes] ? eyes : null
  const shown = activeEyes ?? (blinking && layers.proud ? 'proud' : null)
  for (const name of FACES) showLayer(name, name === shown, name === activeEyes)
}

function blink() {
  blinking = true
  showEyes()
  setTimeout(() => { blinking = false; showEyes() }, 120)
}
;(function blinkLater() {
  setTimeout(() => {
    blink()
    if (Math.random() < 0.2) setTimeout(blink, 260)
    blinkLater()
  }, 2500 + Math.random() * 3500)
})()

// ---------- acting: the Waffle tags she is saying change her face and move her ----------
// There are no drawings for other tags (sad, angry, afraid, disgusted, sighing, crying…): her voice plays them.

/** Her face while inside `span`, or null: wide eyes (blank white when shouted too), shy closed eyes, star eyes for an
 *  exclaimed <happy>. */
function spanFace(span: string, now: Acting): string | null {
  if (span === 'surprised') return now.spans.includes('shouting') ? 'startled' : 'surprised'
  if (span === 'embarrassed') return 'proud'
  if (span === 'happy' && now.exclaims) return 'sparkle'
  return null
}
const POSES: Record<string, string> = { embarrassed: 'shy', whispering: 'whisper', shouting: 'shout' } // held while inside the span
const ENTER: Record<string, string> = { happy: 'hop', surprised: 'recoil' } // one move as the span starts
const SOUNDS: Record<string, { eyes: string; move: string; ms: number }> = {
  laughing: { eyes: 'laugh', move: 'hop2', ms: 900 },
  gasping: { eyes: 'startled', move: 'recoil', ms: 700 },
}
const MOVES: Record<string, [Keyframe[], number]> = {
  hop: [[{ translate: '0 0' }, { translate: '0 -12px', offset: 0.4 }, { translate: '0 0' }], 320],
  hop2: [[{ translate: '0 0' }, { translate: '0 -10px', offset: 0.2 }, { translate: '0 0', offset: 0.45 }, { translate: '0 -8px', offset: 0.65 }, { translate: '0 0' }], 800],
  recoil: [[{ translate: '0 0' }, { translate: '0 9px', offset: 0.25 }, { translate: '0 0' }], 450],
}
const still = matchMedia('(prefers-reduced-motion: reduce)')
const character = $('character')
let spans: string[] = []
let pose = ''
let soundsDone = 0 // of the reply being spoken
let sound: { eyes: string | null; until: number } = { eyes: null, until: 0 }
let moving: Animation | undefined

function move(name: string | undefined) {
  if (!name) return
  if (still.matches || !MOVES[name]) return
  moving?.cancel()
  const [frames, ms] = MOVES[name]!
  moving = character.animate(frames, { duration: ms, easing: 'ease-out' })
}

/** `now` is what actingAt gives at her voice (+ exclaims: the sentence ends in ！), or null for her usual face
 *  (not speaking, paused, cut off). */
function act(now: Acting | null) {
  const next = now?.spans ?? []
  if (!now) {
    sound.until = 0
    if (moving?.playState === 'running') moving.cancel()
  }
  for (const span of next) if (!spans.includes(span)) move(ENTER[span])
  for (const name of now?.sounds.slice(soundsDone) ?? []) {
    if (!SOUNDS[name]) continue
    move(SOUNDS[name].move)
    sound = { eyes: SOUNDS[name].eyes, until: performance.now() + SOUNDS[name].ms }
  }
  if (now) soundsDone = now.sounds.length
  spans = next
  const inner = (map: Record<string, string>) => { const span = next.findLast((s) => map[s]); return span && map[span] }
  const nextEyes = (performance.now() < sound.until && sound.eyes) || (now && next.map((span) => spanFace(span, now)).findLast(Boolean)) || null
  if (nextEyes !== eyes) {
    eyes = nextEyes
    showEyes()
  }
  const nextPose = inner(POSES) ?? ''
  if (nextPose !== pose) {
    if (pose) character.classList.remove(pose)
    if (nextPose) character.classList.add(nextPose)
    pose = nextPose
  }
}

// ---------- gestures (scripts/build-clips.py, src/shared/gestures.ts) ----------
// While she talks she makes one after another, picked for the sentence she is saying; each starts and ends in her rest
// pose. She also listens when the user starts talking and waves when a call starts or ends. Her mouth and tag eyes are
// drawn onto the clip's moving face, frame by frame. The next gesture loads in the hidden player while the shown one
// holds its frame, so she never blanks between two.

let clips: Record<string, Clip> = {}
try {
  const res = await fetch(`${charDir}/clips/clips.json`)
  if (res.ok) clips = await res.json()
} catch {}
const seconds: Record<string, number> = {}
for (const [name, c] of Object.entries(clips)) seconds[name] = c.frames / c.fps
const clipUrls: Record<string, Promise<string>> = {}
const clipUrl = (name: string) => (clipUrls[name] ??= fetch(`${charDir}/clips/${name}.webm`).then((r) => r.blob()).then(URL.createObjectURL)
  .catch((e) => { delete clipUrls[name]; throw e })) // a failed load is tried again next time
for (const name of Object.keys(clips)) clipUrl(name).catch(() => {}) // ready before the first one plays

const players = [$<HTMLVideoElement>('clip'), $<HTMLVideoElement>('clip2')]
const face = $('face')
let front = 0
let playing: { name: string; token: number } | null = null // the gesture on screen
let starting = false
let clipToken = 0
let zIndex = 1
let recent: string[] = [] // gestures made so far, oldest first
let listenedAt = -Infinity
let lookedAt = 0

const faceLayers = ([...face.children] as HTMLImageElement[]).filter((img) => Boolean(layers[img.dataset.layer!]))

/** Lay her mouths and eyes on the clip's face: layer pixels → canvas → clip pixels → shown pixels. */
function placeFace(name: string, frame: number) {
  const c = clips[name]
  const i = Math.min(c.frames - 1, Math.max(0, frame))
  const [a, b, e, c2, d, f] = c.face[i]
  const s = character.clientWidth / (players[front].videoWidth || 600)
  for (const img of faceLayers) {
    const [x0, y0] = layers[img.dataset.layer!]
    img.style.transform = `matrix(${s * a}, ${s * c2}, ${s * b}, ${s * d}, ${s * (a * x0 + b * y0 + e)}, ${s * (c2 * x0 + d * y0 + f)})`
  }
  face.style.filter = `brightness(${c.gain[i]})` // the clip's light on her face
}

/** Follow the shown player frame by frame. */
function follow(player: HTMLVideoElement, token: number, name: string) {
  player.requestVideoFrameCallback((_, meta) => {
    if (playing?.token !== token) return
    placeFace(name, Math.round(meta.mediaTime * clips[name].fps))
    follow(player, token, name)
  })
}

async function playClip(name: string) {
  if (still.matches || !clips[name]) return stopClip() // nothing left on screen from the last one
  const token = ++clipToken
  const player = players[1 - front]
  starting = true
  try {
    player.src = await clipUrl(name)
    if (token !== clipToken) return
    await player.play()
  } catch {
    if (token === clipToken) stopClip()
    return
  } finally {
    if (token === clipToken) starting = false
  }
  if (token !== clipToken) return player.pause()
  const old = players[front]
  front = 1 - front
  player.style.zIndex = String(++zIndex) // over the one before; that one keeps its frame until this covers it
  player.classList.add('shown')
  playing = { name, token }
  recent = [...recent.slice(-5), name]
  placeFace(name, 0)
  follow(player, token, name)
  player.onended = () => { if (token === clipToken) next() }
  setTimeout(() => {
    if (token !== clipToken) return
    character.classList.add('clip') // the stills hide once it covers them
    old.classList.remove('shown')
    old.pause()
  }, 150)
}

/** Back to the stills: they show at once and the clip fades out over them. */
function stopClip() {
  const token = ++clipToken
  playing = null
  starting = false
  character.classList.remove('clip')
  for (const player of players) player.classList.remove('shown')
  setTimeout(() => { if (token === clipToken) for (const player of players) player.pause() }, 160)
}

/** A gesture ended: the next one while she talks (or a wave she still owes), else the stills. */
function next() {
  const name = gestureNow()
  if (name) playClip(name)
  else stopClip()
}

const talking = () => segs.size > 0 && reply.from !== null && !reply.cut && !reply.done && out.state === 'running' && out.currentTime >= reply.from

/** Where her voice is in the reply: the sentences, the one being said, and how much is said. */
function whereInReply() {
  const all = sentences(reply.raw)
  const said = cutAt(reply.raw, out.currentTime - (reply.from ?? 0)).length
  let i = all.findIndex((s) => s.end > said)
  if (i < 0) i = all.length - 1
  return { all, i, said }
}

/** A sentence that waves (hello, bye) she hasn't waved for yet. */
const isWave = (gesture: string | null) => gesture !== null && WAVES.has(gesture)
const waves = (s: Sentence) => isWave(gestureFor(s.text)) && !reply.waved.has(s.start)

/** The gesture to make now, or null. */
function gestureNow(): string | null {
  if (!talking()) { // she just finished: the closing wave she said but had no time to make (bye after the words)
    const owed = !reply.cut && performance.now() - reply.doneAt < 2500 && sentences(reply.raw).at(-1)
    if (!owed || !waves(owed)) return null
    reply.waved.add(owed.start)
    return gestureFor(owed.text)
  }
  const { all, i, said } = whereInReply()
  if (i < 0) return null
  const later = all.slice(i + 1).find(waves)
  const waveIn = later ? secondsToSay(reply.raw.slice(said, later.start)) : Infinity
  const waved = isWave(gestureFor(all[i].text)) && reply.waved.has(all[i].start) // no second wave for one sentence
  const name = pickGesture({ text: waved ? '' : all[i].text, recent, waveIn, seconds })
  if (isWave(name)) reply.waved.add(all[i].start)
  return name
}

/** Called with her voice: start a gesture when none is on (checked a few times a second). */
function gesture() {
  const now = performance.now()
  if (playing || starting || still.matches || now - lookedAt < 250) return
  lookedAt = now
  if (!talking()) return
  const name = gestureNow()
  if (name) playClip(name)
}

/** The user started talking: she listens (at most every 8 s, never over a gesture or her own voice). */
function listen() {
  if (playing || starting || segs.size || performance.now() - listenedAt < 8000) return
  listenedAt = performance.now()
  playClip(Math.random() < 0.5 ? 'listen' : 'nod')
}

// ---------- her voice: segments from the main process, played back to back ----------

const out = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
const analyser = out.createAnalyser()
analyser.fftSize = 1024
analyser.connect(out.destination)
const segs = new Map<number, Seg>()
const START = 0.25 // s
let cursor = 0

api.on('audio:frame', ({ seg, channels, pcm }) => {
  const samples = pcm.length / channels
  const buffer = out.createBuffer(channels, samples, 48000)
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < samples; i++) data[i] = pcm[i * channels + c] / 32768
  }
  const source = out.createBufferSource()
  source.buffer = buffer
  source.connect(analyser)
  // Waffle's first half second comes slower than real time: hold her voice back a moment when it starts (or ran dry),
  // so it doesn't stutter; after that it arrives well ahead.
  if (cursor < out.currentTime + 0.05) cursor = out.currentTime + START
  const s = segs.get(seg) ?? newSeg(seg)
  source.start(cursor)
  cursor += buffer.duration
  s.end = cursor
  s.sources.add(source)
  source.onended = () => {
    s.sources.delete(source)
    finish(seg)
  }
})

function newSeg(seg: number): Seg {
  const s: Seg = { start: cursor, end: cursor, sources: new Set(), flushed: false, reply }
  segs.set(seg, s)
  reply.from ??= s.start
  return s
}

api.on('audio:flush', ({ seg }) => {
  const s = segs.get(seg)
  if (!s) return
  s.flushed = true
  finish(seg)
})

function finish(seg: number) {
  const s = segs.get(seg)
  if (!s?.flushed || s.sources.size) return
  segs.delete(seg)
  api.send('played', { seg, ms: (s.end - s.start) * 1000, interrupted: false })
}

api.on('audio:clear', () => {
  stopClip() // cut off: the gesture stops with her voice
  const now = out.currentTime
  for (const [seg, s] of segs) {
    for (const source of s.sources) {
      source.onended = null
      source.stop()
    }
    api.send('played', { seg, ms: Math.max(0, Math.min(now, s.end) - s.start) * 1000, interrupted: true })
    s.reply.cut = true // the subtitle stays at the words she got to
    toldAll(s.reply) // the reply that was playing: the next one may already be thinking
  }
  segs.clear()
  cursor = 0
  if (out.state === 'suspended') out.resume()
  if (agentState === 'listening') showBubble(9000)
})
api.on('audio:pause', () => out.suspend())
api.on('audio:resume', () => out.resume())

const wave = new Float32Array(analyser.fftSize)
;(function lipSync() {
  analyser.getFloatTimeDomainData(wave)
  let sum = 0
  for (const v of wave) sum += v * v
  const rms = Math.sqrt(sum / wave.length)
  setMouth(out.state !== 'running' ? 'closed' : rms > WIDE ? 'wide' : rms > HALF ? 'half' : 'closed') // paused: the analyser keeps its last frame
  if (reply.from !== null && !reply.cut && !reply.done && out.currentTime >= reply.from) {
    const said = cutAt(reply.raw, out.currentTime - reply.from)
    setSay(spokenText(said).trim())
    tell(spokenText(said))
    const at = reachedIn(reply.raw, said).length // the word being said, not the last one finished
    const exclaims = /[！!]/.test(sentences(reply.raw).find((x) => x.end > at)?.text ?? '')
    act(out.state === 'running' ? { ...actingAt(reply.raw, said), exclaims } : null) // paused: her usual face until she goes on
    gesture()
  } else act(null)
  requestAnimationFrame(lipSync)
})()

/** The main process hands her words to Soniox as her voice plays them, so it can tell her echo from the user. */
function tell(words: string) {
  if (reply.ended || words.length <= reply.told) return
  api.send('spoken', { text: words.slice(reply.told) })
  reply.told = words.length
}
/** Her reply is over (done, or cut off where she got to). */
function toldAll(r = reply) {
  if (r.told > 0 && !r.ended) api.send('spoken', { end: true })
  r.ended = true
}

// ---------- subtitles: her reply appears at her speaking pace, from when her voice starts ----------

const bubble = $('bubble')
let hideTimer: Timer | undefined

function showBubble(hideAfter?: number) {
  clearTimeout(hideTimer)
  bubble.classList.add('shown')
  if (hideAfter) hideTimer = setTimeout(() => bubble.classList.remove('shown', 'error'), hideAfter)
}

function setSay(text: string, { error = false } = {}) {
  bubble.classList.toggle('error', error)
  $('say').textContent = text
  $('say').scrollTop = 1e6
}

api.on('agent:text', (delta) => {
  reply.raw += delta
  showBubble()
})
let agentState: string | undefined
api.on('agent:state', (state) => {
  agentState = state
  stage.classList.toggle('hearing', state === 'listening')
  if (state === 'thinking') {
    toldAll()
    reply = newReply()
    soundsDone = 0
    setSay('')
    bubble.classList.add('thinking')
    showBubble()
    return
  }
  bubble.classList.remove('thinking')
  // Done talking. Not while her voice is paused because the user may be cutting in: that ends in audio:clear or resume.
  if (state === 'listening' && reply.raw && !segs.size) {
    if (!reply.cut) setSay(spokenText(reply.raw).trim()) // all of it, also when there was no voice
    if (!reply.cut && reply.from !== null) tell(spokenText(reply.raw))
    toldAll()
    reply.done = true
    reply.doneAt = performance.now()
    if (!playing && !starting) next() // a closing wave she still owes
    showBubble(9000)
  }
})
api.on('user:state', (state) => { if (state === 'speaking') listen() })
api.on('user:text', ({ text }) => {
  $('heard').textContent = text ? t('you', { text }) : ''
  if (text) showBubble()
})
api.on('agent:error', (message) => {
  setSay(message, { error: true })
  showBubble(8000)
})

// ---------- setup and errors ----------

const notice = $('notice')
let statusSeen = false
api.on('status', (next) => {
  if (statusSeen && next.mode !== status.mode) playClip(next.mode === 'call' ? 'hello' : 'bye')
  statusSeen = true
  status = next
  t = translator(status.lang)
  translatePage(t, status.lang)
  const charName = status.characterName || 'Lumi'
  character.ariaLabel = charName
  $('text').ariaLabel = t('bar.label', { name: charName })
  stage.classList.toggle('call', status.mode === 'call')
  $<HTMLButtonElement>('call').disabled = !status.hasAsr
  $('call').title = status.mode === 'call' ? t('call.end') : t('call.start')
  $('call').ariaLabel = status.mode === 'call' ? t('call.end') : t('call.startShort')
  const text = status.missing.length ? t('stillNeeded', { items: status.missing.map((k) => t(k)).join(t('list.sep')) })
    : status.error ? t('couldntStart', { error: status.error }) : ''
  $('notice-text').textContent = text
  notice.classList.toggle('shown', Boolean(text))
  if (status.mode === 'call') openMic().then(() => { sending = status.mode === 'call' }, micFailed) // shares an open mic
  else if (!held) closeMic()

  refresh()
})
$('notice-open').addEventListener('click', () => api.send('open-settings'))
$('gear').addEventListener('click', () => api.send('open-settings'))

// ---------- microphone ----------

let mic: Promise<{ stream: MediaStream; ctx: AudioContext }> | undefined // overlapping opens share one microphone
let sending = false
let held = false
let latched = false // started by the global shortcut: ends on its next press, not on key-up or blur
let latchTimer: Timer | undefined
let idleClose: Timer | undefined

function openMic() {
  clearTimeout(idleClose)
  if (!mic) {
    const opening = (mic = startMic())
    opening.catch(() => { if (mic === opening) mic = undefined }) // a later open may have replaced it
  }
  return mic
}

async function startMic() {
  if (!(await api.invoke('mic-access'))) throw new Error(t('micDenied'))
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  })
  const ctx = new AudioContext({ sampleRate: 48000 })
  await ctx.audioWorklet.addModule('mic-worklet.js')
  const node = new AudioWorkletNode(ctx, 'mic-frames', { numberOfOutputs: 0 })
  node.port.onmessage = (e: MessageEvent<Int16Array>) => { if (sending) api.send('mic', e.data) }
  ctx.createMediaStreamSource(stream).connect(node)
  return { stream, ctx }
}

function closeMic() {
  sending = false
  mic?.then(({ stream, ctx }) => {
    stream.getTracks().forEach((t) => t.stop())
    ctx.close()
  }, () => {})
  mic = undefined
}

function micFailed(error: unknown) {
  setSay(error instanceof Error ? error.message : String(error), { error: true })
  showBubble(8000)
  if (status.mode === 'call') api.send('mode', 'ptt')
}

async function pttDown() {
  if (held || !status.hasAsr || status.mode === 'call') return
  held = true
  refresh()
  listen()
  api.send('ptt', true)
  try {
    await openMic()
    sending = held
  } catch (error) {
    micFailed(error)
    pttUp()
  }
}

function pttUp() {
  latched = false
  clearTimeout(latchTimer)
  if (!held) return
  held = false
  refresh()
  setTimeout(() => { // a short tail so the last syllable is sent before the turn ends
    if (held) return
    sending = false
    api.send('ptt', false)
    idleClose = setTimeout(() => { if (!held && status.mode !== 'call') closeMic() }, 20000)
  }, 200)
}

function noAsr() {
  if (talking()) return // the bubble is her subtitles now
  setSay(t('noAsr'), { error: true })
  showBubble(5000)
}

// Hold Space to talk while the text box is empty (or not focused); with words in it, Space types a space.
addEventListener('keydown', (e) => {
  const box = $<HTMLInputElement>('text')
  if (e.code === 'Space' && !e.isComposing && (held || document.activeElement !== box || !box.value.trim())) {
    e.preventDefault()
    if (e.repeat || status.mode === 'call') return
    if (!status.hasAsr) return noAsr()
    pttDown()
  }
  if (e.key === 'Escape') box.blur()
})
addEventListener('keyup', (e) => { if (e.code === 'Space') pttUp() })
addEventListener('blur', () => { if (!latched) pttUp() })
api.on('ptt:toggle', () => {
  if (held) return pttUp()
  if (status.mode === 'call') return
  if (!status.hasAsr) return noAsr()
  latched = true // before pttDown draws the hint
  pttDown()
  latched = held
  latchTimer = setTimeout(pttUp, 60000) // a forgotten press doesn't keep streaming to the user's ASR
})

$('call').addEventListener('click', () => api.send('mode', status.mode === 'call' ? 'ptt' : 'call'))

// ---------- typing ----------

let typedAt = 0
$<HTMLInputElement>('text').addEventListener('input', () => {
  if (performance.now() - typedAt > 3000) api.send('typing') // open the voice connection while they type
  typedAt = performance.now()
})
$('bar').addEventListener('submit', (e) => {
  e.preventDefault()
  const text = $<HTMLInputElement>('text').value.trim()
  if (!text) return
  $<HTMLInputElement>('text').value = ''
  $('heard').textContent = t('you', { text })
  api.send('say', text)
})
$<HTMLInputElement>('text').addEventListener('focus', refresh)
$<HTMLInputElement>('text').addEventListener('blur', refresh)

// ---------- click-through on transparent pixels, drag to move ----------

const alpha = await (async () => {
  const img = $<HTMLImageElement>('base')
  await img.decode()
  const w = 97, h = 128
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, 0, 0, w, h)
  return { w, h, data: ctx.getImageData(0, 0, w, h).data }
})()

function overCharacter(x: number, y: number) {
  const r = $('character').getBoundingClientRect()
  const ix = Math.floor(((x - r.left) / r.width) * alpha.w)
  const iy = Math.floor(((y - r.top) / r.height) * alpha.h)
  if (ix < 0 || iy < 0 || ix >= alpha.w || iy >= alpha.h) return false
  return alpha.data[(iy * alpha.w + ix) * 4 + 3] > 40
}

let hovering = false
let leaveTimer: Timer | undefined
function refresh() {
  const active = hovering || held || status.mode === 'call' || document.activeElement === $<HTMLInputElement>('text') || $<HTMLInputElement>('text').value
  clearTimeout(leaveTimer)
  if (active) stage.classList.add('active')
  else leaveTimer = setTimeout(() => stage.classList.remove('active'), 1200)
  stage.classList.toggle('talking', held)
  $<HTMLInputElement>('text').placeholder = t(held ? (latched ? 'bar.latched' : 'bar.holding')
    : status.mode === 'call' ? 'bar.call' : status.hasAsr ? 'bar.idle' : 'bar.noAsr', { name: status.characterName || 'Lumi' })
}

let passing: boolean | null = null
addEventListener('mousemove', (e) => {
  const target = document.elementFromPoint(e.clientX, e.clientY)
  const hit = Boolean(target?.closest('#bar, #bubble.shown, #notice.shown')) || overCharacter(e.clientX, e.clientY)
  if (passing !== !hit) api.send('pass', (passing = !hit))
  if (hovering !== hit) {
    hovering = hit
    refresh()
  }
})

stage.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !overCharacter(e.clientX, e.clientY) || (e.target as Element).closest('#bar, #bubble, #notice')) return
  const sx = e.screenX
  const sy = e.screenY
  let moved = false
  api.send('drag-start')
  const move = (ev: MouseEvent) => {

    const dx = ev.screenX - sx
    const dy = ev.screenY - sy
    if (Math.abs(dx) + Math.abs(dy) > 3) moved = true
    if (moved) api.send('drag', dx, dy)
  }
  const up = () => {
    removeEventListener('mousemove', move)
    removeEventListener('mouseup', up)
    if (!moved) $<HTMLInputElement>('text').focus() // a click on Lumi: talk to her
  }
  addEventListener('mousemove', move)
  addEventListener('mouseup', up)
})

api.send('ready')
