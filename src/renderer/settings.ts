import { LANGUAGES, STRINGS, translatePage, translator, type Lang } from '../shared/i18n.ts'

const api = window.api
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => $<HTMLInputElement>(id)
const select = (id: string) => $<HTMLSelectElement>(id)
const s = await api.invoke('settings:get')
const keyName = (kind: string, provider: string) => (kind === 'aniwaffle' ? 'aniwaffle' : `${kind}:${provider}`)
let lang: Lang = s.language
let t = translator(lang)
// A name with its own entry in i18n.ts is translated; brand names (OpenAI, Groq…) stay as they are.
const named = (key: string, fallback: string) => (key in STRINGS.en ? t(key) : fallback)

const charById = new Map(s.characters.map((c) => [c.id, c]))
for (const c of s.characters) select('character').add(new Option(c.name, c.id))
for (const id of Object.keys(s.waffleModels)) select('aw-model').add(new Option('', id))
for (const id of Object.keys(s.llmProviders)) select('llm-provider').add(new Option('', id))
for (const id of Object.keys(s.asrProviders)) select('asr-provider').add(new Option('', id))
select('asr-provider').add(new Option('', 'none'))
if (![...select('aw-base').options].some((o) => o.value === s.aniwaffle.baseUrl)) select('aw-base').add(new Option(s.aniwaffle.baseUrl, s.aniwaffle.baseUrl))

select('character').value = s.character
if (select('character').selectedIndex < 0 && s.characters[0]) select('character').value = s.characters[0].id
const selectedChar = () => charById.get(select('character').value) ?? s.characters[0]
let activeCharId = selectedChar()?.id ?? s.character

select('aw-base').value = s.aniwaffle.baseUrl
select('aw-model').value = s.aniwaffle.model
select('llm-provider').value = s.llm.provider
if (select('llm-provider').selectedIndex < 0) select('llm-provider').value = Object.keys(s.llmProviders)[0]
input('llm-model').value = s.llm.model
input('llm-base').value = s.llm.baseURL
select('asr-provider').value = s.asr.provider
select('asr-language').value = s.asr.language
if (select('asr-language').selectedIndex < 0) select('asr-language').value = '' // a language no longer offered (Chinese): Auto
$<HTMLTextAreaElement>('persona').value = s.persona || selectedChar()?.defaultPersona || s.defaultPersona

function syncCharacter() {
  const char = selectedChar()
  if (!char) return
  $<HTMLImageElement>('avatar').src = `../../assets/characters/${encodeURIComponent(char.id)}/avatar.png`
  $('persona-label').textContent = t('persona.label', { name: char.name })
}

// clear: empty the field (after saving, or when the service changes); a language switch keeps what was typed.
function keyField(field: HTMLInputElement, name: string, fallback: string, clear: boolean) {
  if (clear) field.value = ''
  field.placeholder = s.hasKey[name] ? t('key.saved') : fallback
}

function syncAniwaffle({ clear = true } = {}) {
  keyField(input('aw-key'), 'aniwaffle', s.envAniwaffle ? t('key.env') : t('key.pasteAw'), clear)
}

function syncLlm({ clear = true } = {}) {
  const provider = select('llm-provider').value
  const preset = s.llmProviders[provider]
  $('llm-key-row').hidden = Boolean(preset.noKey)
  keyField(input('llm-key'), keyName('llm', provider), t('key.paste'), clear)
  input('llm-model').placeholder = preset.model ? t('llm.modelDefault', { model: preset.model }) : t('llm.modelRequired')
  $('llm-base-row').hidden = !preset.ownUrl
  input('llm-base').placeholder = preset.baseURL || 'https://…/v1'
}

function syncAsr({ clear = true } = {}) {
  const provider = select('asr-provider').value
  $('asr-key-row').hidden = provider === 'none'
  if (provider !== 'none') keyField(input('asr-key'), keyName('asr', provider), t('key.paste'), clear)
}

// All the page's text in the current language.
let voiceNote = '' // an i18n key, or '' (an error from the server is shown as it came)
function render() {
  translatePage(t, lang)
  document.title = t('settings.window')
  syncCharacter()
  for (const o of select('aw-model').options) o.text = s.waffleModels[o.value] // product names, the same in every language
  for (const o of select('llm-provider').options) o.text = named(`provider.${o.value}`, s.llmProviders[o.value].name)
  for (const o of select('asr-provider').options) o.text = o.value === 'none' ? t('asr.none') : named(`provider.${o.value}`, s.asrProviders[o.value].name)
  syncAniwaffle({ clear: false })
  syncLlm({ clear: false })
  syncAsr({ clear: false })
  if (voiceNote) $('aw-voice-note').textContent = t(voiceNote)
  for (const b of $('lang').children as HTMLCollectionOf<HTMLButtonElement>) b.ariaChecked = String(b.value === lang)
}

for (const [code, name] of Object.entries(LANGUAGES) as [Lang, string][]) {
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

function note(key: string) {
  voiceNote = key
  $('aw-voice-note').textContent = key ? t(key) : ''
}

select('character').addEventListener('change', () => {
  const prev = charById.get(activeCharId)
  const next = selectedChar()
  if (!next) return
  activeCharId = next.id
  const personaBox = $<HTMLTextAreaElement>('persona')
  if (!personaBox.value.trim() || (prev && personaBox.value.trim() === prev.defaultPersona.trim())) {
    personaBox.value = next.defaultPersona
  }
  const voiceSelect = select('aw-voice')
  if (prev && (!voiceSelect.value || voiceSelect.value === prev.defaultVoiceId)) {
    if ([...voiceSelect.options].some((o) => o.value === next.defaultVoiceId)) {
      voiceSelect.value = next.defaultVoiceId
    }
  }
  syncCharacter()
})
select('llm-provider').addEventListener('change', () => {
  input('llm-model').value = ''
  input('llm-base').value = ''
  syncLlm()
})
select('asr-provider').addEventListener('change', () => syncAsr())
$('persona-reset').addEventListener('click', () => { $<HTMLTextAreaElement>('persona').value = selectedChar()?.defaultPersona ?? s.defaultPersona })
$('quit').addEventListener('click', () => api.send('quit')) // main asks first

async function loadVoices() {
  const voice = select('aw-voice')
  const current = voice.value || s.aniwaffle.voiceId
  const typed = input('aw-key').value.trim()
  if (!typed && !s.hasKey.aniwaffle && !s.envAniwaffle) {
    voice.replaceChildren() // empty: no voice to pick without a key
    return note('voices.needKey')
  }
  note('voices.loading')
  const listed = await api.invoke('voices:list', { baseUrl: select('aw-base').value, apiKey: typed })
  if ('error' in listed) {
    voice.replaceChildren()
    note(listed.errorKey ?? '')
    if (!listed.errorKey) $('aw-voice-note').textContent = listed.error // from the service: as it came
    return
  }
  voice.replaceChildren(...listed.voices.map((v) => new Option(`${v.name}`, v.id)))
  voice.value = listed.voices.some((v) => v.id === current) ? current : listed.voices[0]?.id ?? ''
  note('')
}
input('aw-key').addEventListener('change', loadVoices)
select('aw-base').addEventListener('change', loadVoices)

function result(text: string, error = false) {
  $('result').textContent = text
  $('result').classList.toggle('error', error)
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault()
  $<HTMLButtonElement>('save').disabled = true
  result(t('saving'))
  const llmProvider = select('llm-provider').value
  const asrProvider = select('asr-provider').value
  const keys: Record<string, string> = {}
  if (input('aw-key').value.trim()) keys.aniwaffle = input('aw-key').value.trim()
  if (input('llm-key').value.trim()) keys[keyName('llm', llmProvider)] = input('llm-key').value.trim()
  if (asrProvider !== 'none' && input('asr-key').value.trim()) keys[keyName('asr', asrProvider)] = input('asr-key').value.trim()
  const saved = await api.invoke('settings:save', {
    character: select('character').value,
    aniwaffle: { baseUrl: select('aw-base').value, model: select('aw-model').value, ...(select('aw-voice').value ? { voiceId: select('aw-voice').value } : {}) },
    llm: { provider: llmProvider, model: input('llm-model').value.trim(), baseURL: input('llm-base').value.trim() },
    asr: { provider: asrProvider, language: select('asr-language').value },
    persona: $<HTMLTextAreaElement>('persona').value,
    keys,
  })
  $<HTMLButtonElement>('save').disabled = false
  if ('error' in saved) return result(saved.error, true)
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
