import { LANGUAGES, STRINGS, translatePage, translator } from '../shared/i18n.js'

const api = window.api
const $ = (id) => document.getElementById(id)
const s = await api.invoke('settings:get')
const keyName = (kind, provider) => (kind === 'aniwaffle' ? 'aniwaffle' : `${kind}:${provider}`)
let lang = s.language
let t = translator(lang)
// A name with its own entry in i18n.js is translated; brand names (OpenAI, Groq…) stay as they are.
const named = (key, fallback) => (STRINGS.en[key] ? t(key) : fallback)

for (const id of Object.keys(s.waffleModels)) $('aw-model').add(new Option('', id))
for (const id of Object.keys(s.llmProviders)) $('llm-provider').add(new Option('', id))
for (const id of Object.keys(s.asrProviders)) $('asr-provider').add(new Option('', id))
$('asr-provider').add(new Option('', 'none'))
if (![...$('aw-base').options].some((o) => o.value === s.aniwaffle.baseUrl)) $('aw-base').add(new Option(s.aniwaffle.baseUrl, s.aniwaffle.baseUrl))

$('aw-base').value = s.aniwaffle.baseUrl
$('aw-model').value = s.aniwaffle.model
$('llm-provider').value = s.llm.provider
$('llm-model').value = s.llm.model
$('llm-base').value = s.llm.baseURL
$('asr-provider').value = s.asr.provider
$('asr-language').value = s.asr.language
if ($('asr-language').selectedIndex < 0) $('asr-language').value = '' // a language no longer offered (Chinese): Auto
$('persona').value = s.persona || s.defaultPersona

// clear: empty the field (after saving, or when the service changes); a language switch keeps what was typed.
function keyField(input, name, fallback, clear) {
  if (clear) input.value = ''
  input.placeholder = s.hasKey[name] ? t('key.saved') : fallback
}

function syncAniwaffle({ clear = true } = {}) {
  keyField($('aw-key'), 'aniwaffle', s.envAniwaffle ? t('key.env') : t('key.pasteAw'), clear)
}

function syncLlm({ clear = true } = {}) {
  const provider = $('llm-provider').value
  const preset = s.llmProviders[provider]
  $('llm-key-row').hidden = Boolean(preset.noKey)
  keyField($('llm-key'), keyName('llm', provider), t('key.paste'), clear)
  $('llm-model').placeholder = preset.model ? t('llm.modelDefault', { model: preset.model }) : t('llm.modelRequired')
  $('llm-base-row').hidden = !preset.ownUrl
  $('llm-base').placeholder = preset.baseURL || 'https://…/v1'
}

function syncAsr({ clear = true } = {}) {
  const provider = $('asr-provider').value
  $('asr-key-row').hidden = provider === 'none'
  if (provider !== 'none') keyField($('asr-key'), keyName('asr', provider), t('key.paste'), clear)
}

// All the page's text in the current language.
let voiceNote = '' // an i18n key, or '' (an error from the server is shown as it came)
function render() {
  translatePage(t, lang)
  document.title = t('settings.window')
  for (const o of $('aw-model').options) o.text = s.waffleModels[o.value] // product names, the same in every language
  for (const o of $('llm-provider').options) o.text = named(`provider.${o.value}`, s.llmProviders[o.value].name)
  for (const o of $('asr-provider').options) o.text = o.value === 'none' ? t('asr.none') : named(`provider.${o.value}`, s.asrProviders[o.value].name)
  syncAniwaffle({ clear: false })
  syncLlm({ clear: false })
  syncAsr({ clear: false })
  if (voiceNote) $('aw-voice-note').textContent = t(voiceNote)
  for (const b of $('lang').children) b.ariaChecked = String(b.value === lang)
}

for (const [code, name] of Object.entries(LANGUAGES)) {
  const b = Object.assign(document.createElement('button'), { type: 'button', value: code, textContent: name })
  b.setAttribute('role', 'radio')
  b.lang = code
  b.addEventListener('click', async () => {
    if (code === lang) return
    lang = code
    t = translator(lang)
    result('')
    render()
    await api.invoke('language:set', code) // the character window and the menu bar menu follow
  })
  $('lang').append(b)
}

function note(key) {
  voiceNote = key
  $('aw-voice-note').textContent = key ? t(key) : ''
}

$('llm-provider').addEventListener('change', () => {
  $('llm-model').value = ''
  $('llm-base').value = ''
  syncLlm()
})
$('asr-provider').addEventListener('change', () => syncAsr())
$('persona-reset').addEventListener('click', () => { $('persona').value = s.defaultPersona })

async function loadVoices() {
  const select = $('aw-voice')
  const current = select.value || s.aniwaffle.voiceId
  const typed = $('aw-key').value.trim()
  if (!typed && !s.hasKey.aniwaffle && !s.envAniwaffle) {
    select.replaceChildren() // empty: no voice to pick without a key
    return note('voices.needKey')
  }
  note('voices.loading')
  const result = await api.invoke('voices:list', { baseUrl: $('aw-base').value, apiKey: typed })
  if (result.error) {
    select.replaceChildren()
    note(result.errorKey ?? '')
    if (!result.errorKey) $('aw-voice-note').textContent = result.error // from the service: as it came
    return
  }
  select.replaceChildren(...result.voices.map((v) => new Option(`${v.name}`, v.id)))
  select.value = result.voices.some((v) => v.id === current) ? current : result.voices[0]?.id ?? ''
  note('')
}
$('aw-key').addEventListener('change', loadVoices)
$('aw-base').addEventListener('change', loadVoices)

function result(text, error = false) {
  $('result').textContent = text
  $('result').classList.toggle('error', error)
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault()
  $('save').disabled = true
  result(t('saving'))
  const llmProvider = $('llm-provider').value
  const asrProvider = $('asr-provider').value
  const keys = {}
  if ($('aw-key').value.trim()) keys.aniwaffle = $('aw-key').value.trim()
  if ($('llm-key').value.trim()) keys[keyName('llm', llmProvider)] = $('llm-key').value.trim()
  if (asrProvider !== 'none' && $('asr-key').value.trim()) keys[keyName('asr', asrProvider)] = $('asr-key').value.trim()
  const saved = await api.invoke('settings:save', {
    aniwaffle: { baseUrl: $('aw-base').value, model: $('aw-model').value, ...($('aw-voice').value ? { voiceId: $('aw-voice').value } : {}) },
    llm: { provider: llmProvider, model: $('llm-model').value.trim(), baseURL: $('llm-base').value.trim() },
    asr: { provider: asrProvider, language: $('asr-language').value },
    persona: $('persona').value,
    keys,
  })
  $('save').disabled = false
  if (saved.error) return result(saved.error, true)
  for (const name of Object.keys(keys)) s.hasKey[name] = true
  syncAniwaffle()
  syncLlm()
  syncAsr()
  if (saved.missing.length) result(t('saved.missing', { items: saved.missing.map((k) => t(k)).join(t('list.sep')) }))
  else result(saved.ready ? t('saved.ready') : t('saved.failed'), !saved.ready)
})

render()
loadVoices()
addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 0), { passive: true })
