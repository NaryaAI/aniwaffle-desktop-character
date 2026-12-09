const api = window.lumi
const $ = (id) => document.getElementById(id)
const s = await api.invoke('settings:get')
const keyName = (kind, provider) => (kind === 'aniwaffle' ? 'aniwaffle' : `${kind}:${provider}`)

for (const [id, name] of Object.entries(s.waffleModels)) $('aw-model').add(new Option(name, id))
for (const [id, p] of Object.entries(s.llmProviders)) $('llm-provider').add(new Option(p.name, id))
for (const [id, p] of Object.entries(s.asrProviders)) $('asr-provider').add(new Option(p.name, id))
$('asr-provider').add(new Option('不用语音（只打字）', 'none'))
if (![...$('aw-base').options].some((o) => o.value === s.aniwaffle.baseUrl)) $('aw-base').add(new Option(s.aniwaffle.baseUrl, s.aniwaffle.baseUrl))

$('aw-base').value = s.aniwaffle.baseUrl
$('aw-model').value = s.aniwaffle.model
$('aw-voice').add(new Option(s.aniwaffle.voiceId, s.aniwaffle.voiceId))
$('llm-provider').value = s.llm.provider
$('llm-model').value = s.llm.model
$('llm-base').value = s.llm.baseURL
$('asr-provider').value = s.asr.provider
$('asr-language').value = s.asr.language
$('persona').value = s.persona

function keyField(input, name, fallback = '粘贴你的 key') {
  input.value = ''
  input.placeholder = s.hasKey[name] ? '已保存（不改就留空）' : fallback
}

function syncAniwaffle() {
  keyField($('aw-key'), 'aniwaffle', s.envAniwaffle ? '没填：正在用环境变量里的 key（开发用）' : '粘贴你的 Aniwaffle key')
}

function syncLlm() {
  const provider = $('llm-provider').value
  const preset = s.llmProviders[provider]
  $('llm-key-row').hidden = Boolean(preset.noKey)
  keyField($('llm-key'), keyName('llm', provider))
  $('llm-model').placeholder = preset.model ? `默认 ${preset.model}` : '必填，填这个服务里的模型名'
  $('llm-base-row').hidden = !['custom', 'ollama', 'openrouter'].includes(provider)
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
    $('aw-voice-note').textContent = '填好 key 后列出能用的声音'
    return
  }
  $('aw-voice-note').textContent = '读取声音列表…'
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
  result('保存中，Lumi 会用新设置重新连接…')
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
  if (saved.missing.length) result(`已保存。还差：${saved.missing.join('、')}`)
  else result(saved.ready ? '已保存，Lumi 已经用新设置连好了' : '已保存，但 Lumi 没能启动，错误在她的气泡里', !saved.ready)
})

syncAniwaffle()
syncLlm()
syncAsr()
loadVoices()
