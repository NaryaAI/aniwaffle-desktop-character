// Every string the app shows, in English and Japanese. The language is picked in Settings (EN | 日本語) and starts from the
// system language. Used by the main process (menu bar menu) and both windows. {name} is filled in by t().
// Error text from the services themselves (LLM, speech recognition, Aniwaffle) is shown as they send it.

export const LANGUAGES: Record<Lang, string> = { en: 'EN', ja: '日本語' }
// The input box's hints (bar.*) must fit about 208 px at 14 px in the 340 px window: check both languages after a change.

const en = {
  // character window
  'bar.idle': 'Type, or hold Space to talk',
  'bar.noAsr': 'Type to Lumi…',
  'bar.call': 'In a call: just talk, or type',
  'bar.holding': 'Listening… let go to send',
  'bar.latched': 'Listening… ⌥⇧Space to send',
  'bar.label': 'Type to Lumi, or hold Space to talk',
  'bar.shortcut': 'From any app: ⌥⇧Space to start talking, again to send',
  'call.start': 'Start a call: hands-free, interrupt her anytime',
  'call.startShort': 'Start a call',
  'call.end': 'Hang up',
  'settings': 'Settings',
  'notice.open': 'Open Settings',
  'noAsr': 'To talk, choose a speech recognition service and add its key in Settings',
  'you': 'You: {text}',
  'stillNeeded': 'Still needed: {items}',
  'couldntStart': 'Couldn’t start: {error}',
  'micDenied': 'No microphone access: turn on Aniwaffle Desktop Character in System Settings › Privacy & Security › Microphone',
  'lost': 'Lost the conversation, reconnecting ({reason})',
  'missing.awKey': 'Aniwaffle API key',
  'missing.llmKey': 'LLM key',
  'missing.llmModel': 'LLM model',
  'list.sep': ', ',
  'where.stt': 'Speech recognition',
  'where.llm': 'LLM',
  'where.tts': 'Aniwaffle',
  'error.awKeyInvalid': 'Aniwaffle key is invalid',
  'error.unknownServer': 'Unknown Aniwaffle server',

  // settings window
  'settings.window': 'Aniwaffle Desktop Character Settings',
  'settings.language': 'Language',
  'sec.voice': 'Voice · Aniwaffle',
  'sec.llm': 'Brain · LLM',
  'sec.asr': 'Ears · Speech recognition',
  'sec.persona': 'Persona',
  'apiKey': 'API key',
  'aw.keyHelp': 'Create one at',
  'aw.server': 'Server',
  'aw.serverJp': 'jp.aniwaffle.com (faster in Japan)',
  'aw.voice': 'Voice',
  'model': 'Model',
  'service': 'Service',
  'llm.base': 'API base URL',
  'asr.language': 'Language you speak',
  'asr.auto': 'Auto',
  'lang.ja': 'Japanese',
  'lang.en': 'English',
  'persona.label': 'Who Lumi is (the system prompt sent to the LLM)',
  'persona.reset': 'Restore default',
  'save': 'Save',
  'asr.none': 'None (typing only)',
  'key.paste': 'Paste your key',
  'key.pasteAw': 'Paste your Aniwaffle key',
  'key.saved': 'Saved (leave empty to keep it)',
  'key.env': 'Empty: using the key from the environment (development)',
  'llm.modelDefault': 'Default: {model}',
  'llm.modelRequired': 'Required: the model name at this service',
  'voices.needKey': 'Add your key to list the voices you can use',
  'voices.loading': 'Loading voices…',
  'saving': 'Saving. Lumi reconnects with the new settings…',
  'saved.missing': 'Saved. Still needed: {items}',
  'saved.ready': 'Saved. Lumi is connected with the new settings.',
  'saved.failed': 'Saved, but Lumi couldn’t start: the error is in her speech bubble.',
  'provider.ollama': 'Ollama (on this computer)',
  'provider.custom': 'Other OpenAI-compatible API',

  // menu bar menu
  'tray.hide': 'Hide Lumi',
  'tray.show': 'Show Lumi',
  'tray.settings': 'Settings…',
  'tray.quit': 'Quit Aniwaffle Desktop Character',
  'quit.ask': 'Quit Aniwaffle Desktop Character?',
  'quit.detail': 'She leaves your desktop and stops listening. Open Aniwaffle Desktop Character again to bring her back.',
  'quit.yes': 'Quit',
  'quit.no': 'Cancel',
  'tray.tipReady': 'Aniwaffle Desktop Character · {version} is ready: it installs on quit',
}

/** Every key has its text in both languages (the type checks it). */
export const STRINGS: Record<'en' | 'ja', Record<keyof typeof en, string>> = {
  en,
  ja: {
    'bar.idle': '入力、スペース長押しで話す',
    'bar.noAsr': 'Lumi にメッセージ…',
    'bar.call': '通話中：そのまま話すか、入力',
    'bar.holding': '聞き取り中…離すと送信',
    'bar.latched': '聞き取り中…⌥⇧Space で送信',
    'bar.label': 'Lumi に入力、またはスペース長押しで話す',
    'bar.shortcut': 'どのアプリからでも：⌥⇧Space で話し始め、もう一度押すと送信',
    'call.start': '通話を始める：ハンズフリーで、いつでも割り込めます',
    'call.startShort': '通話を始める',
    'call.end': '通話を終える',
    'settings': '設定',
    'notice.open': '設定を開く',
    'noAsr': '声で話すには、設定で音声認識サービスを選んでキーを入れてください',
    'you': 'あなた：{text}',
    'stillNeeded': 'まだ必要なもの：{items}',
    'couldntStart': '起動できませんでした：{error}',
    'micDenied': 'マイクを使えません：システム設定 › プライバシーとセキュリティ › マイク で Aniwaffle Desktop Character をオンにしてください',
    'lost': '接続が切れました。つなぎ直しています（{reason}）',
    'missing.awKey': 'Aniwaffle の API キー',
    'missing.llmKey': 'LLM のキー',
    'missing.llmModel': 'LLM のモデル',
    'list.sep': '、',
    'where.stt': '音声認識',
    'where.llm': 'LLM',
    'where.tts': 'Aniwaffle',
    'error.awKeyInvalid': 'Aniwaffle のキーが無効です',
    'error.unknownServer': '不明な Aniwaffle サーバーです',

    'settings.window': 'Aniwaffle Desktop Character の設定',
    'settings.language': '言語',
    'sec.voice': '声 · Aniwaffle',
    'sec.llm': '頭脳 · LLM',
    'sec.asr': '耳 · 音声認識',
    'sec.persona': 'キャラクター設定',
    'apiKey': 'API キー',
    'aw.keyHelp': 'キーの作成はこちら：',
    'aw.server': 'サーバー',
    'aw.serverJp': 'jp.aniwaffle.com（日本からはこちらが速い）',
    'aw.voice': '声',
    'model': 'モデル',
    'service': 'サービス',
    'llm.base': 'API のベース URL',
    'asr.language': 'あなたが話す言語',
    'asr.auto': '自動',
    'lang.ja': '日本語',
    'lang.en': '英語',
    'persona.label': 'Lumi はどんな子か（LLM に送るシステムプロンプト）',
    'persona.reset': '最初の設定に戻す',
    'save': '保存',
    'asr.none': 'なし（入力のみ）',
    'key.paste': 'キーを貼り付け',
    'key.pasteAw': 'Aniwaffle のキーを貼り付け',
    'key.saved': '保存済み（空のままなら変わりません）',
    'key.env': '空：環境変数のキーを使います（開発用）',
    'llm.modelDefault': '既定：{model}',
    'llm.modelRequired': '必須：このサービスでのモデル名',
    'voices.needKey': 'キーを入れると、使える声が表示されます',
    'voices.loading': '声を読み込み中…',
    'saving': '保存中。Lumi が新しい設定でつなぎ直します…',
    'saved.missing': '保存しました。まだ必要なもの：{items}',
    'saved.ready': '保存しました。Lumi は新しい設定でつながっています。',
    'saved.failed': '保存しましたが、Lumi を起動できませんでした。エラーは吹き出しに出ています。',
    'provider.ollama': 'Ollama（このパソコンで動かす）',
    'provider.custom': 'その他の OpenAI 互換 API',

    'tray.hide': 'Lumi を隠す',
    'tray.show': 'Lumi を表示',
    'tray.settings': '設定…',
    'tray.quit': 'Aniwaffle Desktop Character を終了',
    'quit.ask': 'Aniwaffle Desktop Character を終了しますか？',
    'quit.detail': 'デスクトップから消え、聞き取りも止まります。もう一度 Aniwaffle Desktop Character を開くと戻ってきます。',
    'quit.yes': '終了',
    'quit.no': 'キャンセル',
    'tray.tipReady': 'Aniwaffle Desktop Character · {version} の準備ができました。終了時にインストールされます',
  },
}

/** The language to use: the saved one, else the system's ('ja…' → Japanese, anything else → English). */
export type Lang = keyof typeof STRINGS
/** Fills a key's {name} slots from `vars`. Keys are plain strings: some are built at runtime (missing.*, where.*). */
export type Translate = (key: string, vars?: Record<string, string | number>) => string

export const pickLanguage = (saved: string | null | undefined, systemLocale = ''): Lang =>
  saved === 'en' || saved === 'ja' ? saved : /^ja\b/i.test(systemLocale) ? 'ja' : 'en'

/** t('key', { name: value }) in `lang`; a key with no text in either language comes back as itself. */
export const translator = (lang: string): Translate => (key, vars = {}) => {
  const strings: Record<string, Record<string, string>> = STRINGS
  return (strings[lang]?.[key] ?? strings.en[key] ?? key).replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m))
}

/** Fill a page's fixed text: data-t (text), data-t-placeholder, data-t-title, data-t-label (aria-label). */
export function translatePage(t: Translate, lang: string, root: Document = document): void {
  root.documentElement.lang = lang
  for (const el of root.querySelectorAll<HTMLElement>('[data-t]')) el.textContent = t(el.dataset.t!)
  for (const el of root.querySelectorAll<HTMLInputElement>('[data-t-placeholder]')) el.placeholder = t(el.dataset.tPlaceholder!)
  for (const el of root.querySelectorAll<HTMLElement>('[data-t-title]')) el.title = t(el.dataset.tTitle!)
  for (const el of root.querySelectorAll<HTMLElement>('[data-t-label]')) el.ariaLabel = t(el.dataset.tLabel!)
}

