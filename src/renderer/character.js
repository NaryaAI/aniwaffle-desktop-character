import { cutAt, spokenText } from '../shared/beats.js'

const api = window.api
const $ = (id) => document.getElementById(id)
const stage = $('stage')
let status = { missing: [], hasAsr: false, mode: 'ptt', ready: false }
let reply = { raw: '', from: null, cut: false, done: false } // the reply being spoken

// ---------- Lumi: one base image, three pixel-aligned layers (two mouths, closed eyes) ----------

const layers = await (await fetch('../../assets/lumi/layers.json')).json()
const [W, H] = layers.size
for (const name of ['mouth-open', 'smile-open', 'proud']) {
  const [x0, y0, x1] = layers[name]
  Object.assign($(name).style, { left: `${(x0 / W) * 100}%`, top: `${(y0 / H) * 100}%`, width: `${((x1 - x0) / W) * 100}%` })
}

// Mouth by loudness, like Larissa's film pipeline: closed (base) / half (mouth-open) / wide (smile-open).
const HALF = 0.035
const WIDE = 0.11
let mouth = 'closed'
let mouthAt = 0
function setMouth(next) {
  const now = performance.now()
  if (next === mouth || now - mouthAt < 70) return
  mouth = next
  mouthAt = now
  $('mouth-open').style.opacity = next === 'half' ? 1 : 0
  $('smile-open').style.opacity = next === 'wide' ? 1 : 0
}

function blink() {
  $('proud').style.opacity = 1
  setTimeout(() => { $('proud').style.opacity = 0 }, 120)
}
;(function blinkLater() {
  setTimeout(() => {
    blink()
    if (Math.random() < 0.2) setTimeout(blink, 260)
    blinkLater()
  }, 2500 + Math.random() * 3500)
})()

// ---------- her voice: segments from the main process, played back to back ----------

const out = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
const analyser = out.createAnalyser()
analyser.fftSize = 1024
analyser.connect(out.destination)
const segs = new Map()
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
  cursor = Math.max(cursor, out.currentTime + 0.05)
  let s = segs.get(seg)
  if (!s) {
    segs.set(seg, (s = { start: cursor, end: cursor, sources: new Set(), flushed: false, reply }))
    reply.from ??= s.start
  }
  source.start(cursor)
  cursor += buffer.duration
  s.end = cursor
  s.sources.add(source)
  source.onended = () => {
    s.sources.delete(source)
    finish(seg)
  }
})

api.on('audio:flush', ({ seg }) => {
  const s = segs.get(seg)
  if (!s) return
  s.flushed = true
  finish(seg)
})

function finish(seg) {
  const s = segs.get(seg)
  if (!s?.flushed || s.sources.size) return
  segs.delete(seg)
  api.send('played', { seg, ms: (s.end - s.start) * 1000, interrupted: false })
}

api.on('audio:clear', () => {
  const now = out.currentTime
  for (const [seg, s] of segs) {
    for (const source of s.sources) {
      source.onended = null
      source.stop()
    }
    api.send('played', { seg, ms: Math.max(0, Math.min(now, s.end) - s.start) * 1000, interrupted: true })
    s.reply.cut = true // the subtitle stays at the words she got to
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
    setSay(spokenText(cutAt(reply.raw, out.currentTime - reply.from)).trim())
  }
  requestAnimationFrame(lipSync)
})()

// ---------- subtitles: her reply appears at her speaking pace, from when her voice starts ----------

const bubble = $('bubble')
let hideTimer

function showBubble(hideAfter) {
  clearTimeout(hideTimer)
  bubble.classList.add('shown')
  if (hideAfter) hideTimer = setTimeout(() => bubble.classList.remove('shown', 'error'), hideAfter)
}

function setSay(text, { error = false } = {}) {
  bubble.classList.toggle('error', error)
  $('say').textContent = text
  $('say').scrollTop = 1e6
}

api.on('agent:text', (delta) => {
  reply.raw += delta
  showBubble()
})
let agentState
api.on('agent:state', (state) => {
  agentState = state
  stage.classList.toggle('hearing', state === 'listening')
  if (state === 'thinking') {
    reply = { raw: '', from: null, cut: false, done: false }
    setSay('')
    bubble.classList.add('thinking')
    showBubble()
    return
  }
  bubble.classList.remove('thinking')
  // Done talking. Not while her voice is paused because the user may be cutting in: that ends in audio:clear or resume.
  if (state === 'listening' && reply.raw && !segs.size) {
    if (!reply.cut) setSay(spokenText(reply.raw).trim()) // all of it, also when there was no voice
    reply.done = true
    showBubble(9000)
  }
})
api.on('user:text', ({ text }) => {
  $('heard').textContent = text ? `你：${text}` : ''
  if (text) showBubble()
})
api.on('agent:error', (message) => {
  setSay(message, { error: true })
  showBubble(8000)
})

// ---------- setup and errors ----------

const notice = $('notice')
api.on('status', (next) => {
  status = next
  stage.classList.toggle('call', status.mode === 'call')
  $('mic').disabled = !status.hasAsr
  $('call').disabled = !status.hasAsr
  $('mic').title = status.hasAsr ? '按住说话（或按住空格）' : '先在设置里选语音识别并填 key'
  $('call').title = status.mode === 'call' ? '挂断' : '开始通话：免提，随时可以打断她'
  const text = status.missing.length ? `还差：${status.missing.join('、')}` : status.error ? `启动失败：${status.error}` : ''
  $('notice-text').textContent = text
  notice.classList.toggle('shown', Boolean(text))
  if (status.mode === 'call') openMic().then(() => { sending = status.mode === 'call' }, micFailed) // shares an open mic
  else if (status.mode !== 'call' && !held) closeMic()
  refresh()
})
$('notice-open').addEventListener('click', () => api.send('open-settings'))
$('gear').addEventListener('click', () => api.send('open-settings'))

// ---------- microphone ----------

let mic // a promise, so overlapping opens share one microphone
let sending = false
let held = false
let idleClose

function openMic() {
  clearTimeout(idleClose)
  if (!mic) {
    const opening = (mic = startMic())
    opening.catch(() => { if (mic === opening) mic = undefined }) // a later open may have replaced it
  }
  return mic
}

async function startMic() {
  if (!(await api.invoke('mic-access'))) throw new Error('没有麦克风权限：系统设置 › 隐私与安全性 › 麦克风，打开 Lumi')
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  })
  const ctx = new AudioContext({ sampleRate: 48000 })
  await ctx.audioWorklet.addModule('mic-worklet.js')
  const node = new AudioWorkletNode(ctx, 'mic-frames', { numberOfOutputs: 0 })
  node.port.onmessage = (e) => { if (sending) api.send('mic', e.data) }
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

function micFailed(error) {
  setSay(error.message, { error: true })
  showBubble(8000)
  if (status.mode === 'call') api.send('mode', 'ptt')
}

async function pttDown() {
  if (held || !status.hasAsr || status.mode === 'call') return
  held = true
  refresh()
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

const micButton = $('mic')
micButton.addEventListener('pointerdown', (e) => { micButton.setPointerCapture(e.pointerId); pttDown() })
micButton.addEventListener('pointerup', pttUp)
micButton.addEventListener('pointercancel', pttUp)
addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.repeat && document.activeElement !== $('text')) { e.preventDefault(); pttDown() }
  if (e.key === 'Escape') $('text').blur()
})
addEventListener('keyup', (e) => { if (e.code === 'Space') pttUp() })
addEventListener('blur', pttUp)

$('call').addEventListener('click', () => api.send('mode', status.mode === 'call' ? 'ptt' : 'call'))

// ---------- typing ----------

let typedAt = 0
$('text').addEventListener('input', () => {
  if (performance.now() - typedAt > 3000) api.send('typing') // open the voice connection while they type
  typedAt = performance.now()
})
$('bar').addEventListener('submit', (e) => {
  e.preventDefault()
  const text = $('text').value.trim()
  if (!text) return
  $('text').value = ''
  $('heard').textContent = `你：${text}`
  api.send('say', text)
})
$('text').addEventListener('focus', refresh)
$('text').addEventListener('blur', refresh)

// ---------- click-through on transparent pixels, drag to move ----------

const alpha = await (async () => {
  const img = $('base')
  await img.decode()
  const w = 97, h = 128
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, w, h)
  return { w, h, data: ctx.getImageData(0, 0, w, h).data }
})()

function overCharacter(x, y) {
  const r = $('character').getBoundingClientRect()
  const ix = Math.floor(((x - r.left) / r.width) * alpha.w)
  const iy = Math.floor(((y - r.top) / r.height) * alpha.h)
  if (ix < 0 || iy < 0 || ix >= alpha.w || iy >= alpha.h) return false
  return alpha.data[(iy * alpha.w + ix) * 4 + 3] > 40
}

let hovering = false
let leaveTimer
function refresh() {
  const active = hovering || held || status.mode === 'call' || document.activeElement === $('text') || $('text').value
  clearTimeout(leaveTimer)
  if (active) stage.classList.add('active')
  else leaveTimer = setTimeout(() => stage.classList.remove('active'), 1200)
  stage.classList.toggle('talking', held)
}

let passing = null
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
  if (e.button !== 0 || !overCharacter(e.clientX, e.clientY) || e.target.closest('#bar, #bubble, #notice')) return
  const sx = e.screenX
  const sy = e.screenY
  let moved = false
  api.send('drag-start')
  const move = (ev) => {
    const dx = ev.screenX - sx
    const dy = ev.screenY - sy
    if (Math.abs(dx) + Math.abs(dy) > 3) moved = true
    if (moved) api.send('drag', dx, dy)
  }
  const up = () => {
    removeEventListener('mousemove', move)
    removeEventListener('mouseup', up)
    if (!moved) $('text').focus() // a click on Lumi: talk to her
  }
  addEventListener('mousemove', move)
  addEventListener('mouseup', up)
})

api.send('ready')
