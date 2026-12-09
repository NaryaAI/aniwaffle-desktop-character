const api = window.api
const $ = (id) => document.getElementById(id)
const s = await api.invoke('settings:get')
const keyName = (kind, provider) => (kind === 'aniwaffle' ? 'aniwaffle' : `${kind}:${provider}`)

for (const [id, name] of Object.entries(s.waffleModels)) $('aw-model').add(new Option(name, id))
for (const [id, p] of Object.entries(s.llmProviders)) $('llm-provider').add(new Option(p.name, id))
for (const [id, p] of Object.entries(s.asrProviders)) $('asr-provider').add(new Option(p.name, id))
$('asr-provider').add(new Option('None (typing only)', 'none'))
if (![...$('aw-base').options].some((o) => o.value === s.aniwaffle.baseUrl)) $('aw-base').add(new Option(s.aniwaffle.baseUrl, s.aniwaffle.baseUrl))

$('aw-base').value = s.aniwaffle.baseUrl
$('aw-model').value = s.aniwaffle.model
$('aw-voice').add(new Option(s.aniwaffle.voiceId, s.aniwaffle.voiceId))
$('llm-provider').value = s.llm.provider
$('llm-model').value = s.llm.model
$('llm-base').value = s.llm.baseURL
$('asr-provider').value = s.asr.provider
$('asr-language').value = s.asr.language
$('persona').value = s.persona || s.defaultPersona

function keyField(input, name, fallback = 'Paste your key') {
  input.value = ''
  input.placeholder = s.hasKey[name] ? 'Saved (leave empty to keep it)' : fallback
}

function syncAniwaffle() {
  keyField($('aw-key'), 'aniwaffle', s.envAniwaffle ? 'Empty: using the key from the environment (development)' : 'Paste your Aniwaffle key')
}

function syncLlm() {
  const provider = $('llm-provider').value
  const preset = s.llmProviders[provider]
  $('llm-key-row').hidden = Boolean(preset.noKey)
  keyField($('llm-key'), keyName('llm', provider))
  $('llm-model').placeholder = preset.model ? `Default: ${preset.model}` : 'Required: the model name at this service'
  $('llm-base-row').hidden = !preset.ownUrl
  $('llm-base').placeholder = preset.baseURL || 'https://…/v1'
}

function syncAsr() {
  const provider = $('asr-provider').value
  $('asr-key-row').hidden = provider === 'none'
  if (provider !== 'none') keyField($('asr-key'), keyName('asr', provider))
}

$('llm-provider').addEventListener('change', () => {
  $('llm-model').value = ''
  $('llm-base').value = ''
  syncLlm()
})
$('asr-provider').addEventListener('change', syncAsr)
$('persona-reset').addEventListener('click', () => { $('persona').value = s.defaultPersona })

async function loadVoices() {
  const select = $('aw-voice')
  const current = select.value || s.aniwaffle.voiceId
  const typed = $('aw-key').value.trim()
  if (!typed && !s.hasKey.aniwaffle && !s.envAniwaffle) {
    $('aw-voice-note').textContent = 'Add your key to list the voices you can use'
    return
  }
  $('aw-voice-note').textContent = 'Loading voices…'
  const result = await api.invoke('voices:list', { baseUrl: $('aw-base').value, apiKey: typed })
  if (result.error) {
    $('aw-voice-note').textContent = result.error
    return
  }
  select.replaceChildren(...result.voices.map((v) => new Option(`${v.name}`, v.id)))
  select.value = result.voices.some((v) => v.id === current) ? current : result.voices[0]?.id ?? ''
  $('aw-voice-note').textContent = ''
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
  result('Saving. Lumi reconnects with the new settings…')
  const llmProvider = $('llm-provider').value
  const asrProvider = $('asr-provider').value
  const keys = {}
  if ($('aw-key').value.trim()) keys.aniwaffle = $('aw-key').value.trim()
  if ($('llm-key').value.trim()) keys[keyName('llm', llmProvider)] = $('llm-key').value.trim()
  if (asrProvider !== 'none' && $('asr-key').value.trim()) keys[keyName('asr', asrProvider)] = $('asr-key').value.trim()
  const saved = await api.invoke('settings:save', {
    aniwaffle: { baseUrl: $('aw-base').value, voiceId: $('aw-voice').value, model: $('aw-model').value },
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
  if (saved.missing.length) result(`Saved. Still needed: ${saved.missing.join(', ')}`)
  else result(saved.ready ? 'Saved. Lumi is connected with the new settings.' : 'Saved, but Lumi couldn’t start: the error is in her speech bubble.', !saved.ready)
})

syncAniwaffle()
syncLlm()
syncAsr()
loadVoices()
addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 0), { passive: true })
