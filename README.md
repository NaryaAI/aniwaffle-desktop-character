# Aniwaffle Desktop Character Demo

Lumi, Aniwaffle's mascot, lives in the bottom-right corner of your screen. Type to her or talk to her: she answers in
Aniwaffle's Waffle TTS voice and acts out the emotion tags in her lines. You choose the LLM and the speech recognition
and use your own API keys for them.

The app runs on your computer. It connects only to Aniwaffle, the services you add keys for, and (installed copies) the
app's update feed on storage.googleapis.com.

Runs on macOS with Apple Silicon.

<img src="docs/lumi-speaking.png" width="240" alt="Lumi on the desktop, answering in a speech bubble"> <img src="docs/settings.png" width="320" alt="The Settings window">

## Get it

Download the DMG from the [latest release](https://github.com/NaryaAI/aniwaffle-desktop-character/releases/latest), or
run it from source with Node.js 24:

```bash
npm install
npm start
```

## Set up

On first launch Lumi tells you what's missing; click "Open Settings" and fill in:

- **Voice · Aniwaffle:** an API key (create one at aniwaffle.com/app/keys), the server (aniwaffle.com or
  jp.aniwaffle.com), a voice and a model. The voice list appears once the key works.
- **Brain · LLM:** OpenAI, Anthropic, Google Gemini, xAI, OpenRouter, Groq, DeepSeek, Ollama on your own computer, or
  any other OpenAI-compatible API.
- **Ears · Speech recognition:** Soniox, OpenAI or Groq, or none (typing only).
- **Persona:** by default Lumi answers in short, casual spoken Japanese, whatever language you use. Whatever you write
  here, Lumi also gets the rules for Waffle's emotion tags and the list of tags she can act out on screen
  (`ACTING_RULES` in `src/main/agent.ts`).

Keys are saved in `settings.json` in the app's data folder (`~/Library/Application Support/Lumi/`), readable only by
your macOS account. Settings shows a saved key only as "Saved".

The app itself is in English or Japanese: use the EN | 日本語 switch at the top right of Settings. On first launch it
follows your Mac's preferred language. All the app's text is in `src/shared/i18n.ts`.

## Using Lumi

- Move the mouse over Lumi and her input bar appears; click her to start typing. Drag her to move her. Clicks on the
  transparent parts of the window go through to whatever is behind it.
- **Talk:** click her, then hold Space while the input box is empty, and let go to send. From any other app, press
  ⌥⇧Space (Option+Shift+Space) to start talking and press it again to send (it sends by itself after 60 seconds).
- **Call:** the phone button starts hands-free mode. Talk whenever you like; talking while she speaks cuts her off,
  except during the first 3 seconds she speaks in a call, while echo cancellation warms up.
  - With Soniox, only words cut her off: a cough, typing, or her own voice from your speakers doesn't.
  - OpenAI and Groq only return text after you stop talking, so any sound cuts her off. Use headphones if your
    speakers are on.
- **Menu bar:** the Lumi icon has Hide / Show Lumi, Settings… and Quit Lumi.
- **Dock:** Lumi has no Dock icon, so she can stay on top of full-screen apps. While Settings is open, a Dock icon shows
  (its menu can quit her). Opening the app again from Finder or Spotlight brings her back and opens Settings: use that
  if her menu bar icon is missing (macOS hides icons that don't fit beside the notch).


## How it works

- `src/main/agent.ts`: the conversation. LiveKit Agents JS's `AgentSession` runs inside Electron's main process,
  without any LiveKit server; the microphone and playback reach the window over IPC. When she is cut off, only the
  part she actually said goes into the conversation history.
  - Push-to-talk with OpenAI or Groq doesn't go through LiveKit's turn handling: these services return text only after
    a pause, and LiveKit drops text that arrives after the key is released. Instead, the audio you held (16 kHz) is
    recognized in one piece when you let go, and the connection is opened when you press the key.
  - Soniox (`stt-rt-v6`) streams words while you talk, so it goes through LiveKit as usual. It is also told the words
    she is saying as they play, to tell her echo apart from you.
- `src/main/waffle-tts.ts`: a Waffle TTS plugin for LiveKit, over Aniwaffle's streaming WebSocket (`/v1/tts/stream`).
  It sends one finished sentence at a time, each with a flush, and opens the next connection ahead of time.
- `src/shared/beats.ts`: estimates how far she has got at Waffle's pace (a kana is one beat, a kanji two, about 5.5
  beats a second). Subtitles appear at that pace, an interruption cuts her reply at that point, and her face follows
  the tag she has reached.
- `src/renderer/character.*`: Lumi's window: transparent, always on top, and clicks go through where she isn't. Her
  mouth follows the loudness of her voice (closed, half open, wide open) and she blinks.

  When she reaches a Waffle tag in her reply, her face and posture change:
  - `<surprised>`: wide eyes and a small jolt back; with `<shouting>` too, blank white eyes.
  - `[gasping]`: blank white eyes and a jolt back. `[laughing]`: eyes squeezed shut, blushing, two little hops.
  - `<happy>`: a hop, and star eyes when the sentence ends with "！".
  - `<embarrassed>`: eyes closed in a smile, leaning to one side.
  - `<whispering>`: she comes a little closer. `<shouting>`: she gets a little bigger.
  - Other tags (sad, angry, sighing, crying…) are acted by her voice only.

  While she talks she makes one of 11 gestures for each sentence (`src/shared/gestures.ts`). Greetings get a wave and
  goodbyes a big wave; a surprise, a question, talking about herself or an exclamation each have their own gesture;
  other sentences take turns between four plain ones. Each gesture starts and ends in her standing pose, and her
  mouth and eyes are drawn onto her moving face on every frame (`assets/lumi/clips/clips.json`). When she isn't
  talking, she listens when you start talking and waves when a call starts or ends.

  With "Reduce motion" turned on in macOS, she makes no gestures and doesn't hop, lean or grow.
- `src/renderer/settings.*`: the Settings window.

## Development

The app is TypeScript. `npm start` compiles `src/` to `dist/` (`npm run build`) and starts Electron; `npm test`
type-checks everything, then Node 24 runs the tests straight from their `.ts` files. What the windows and the main
process send each other is typed in `src/shared/ipc.ts`.

Environment variables can stand in for Settings, but only while Settings has no key for that part:

```bash
ANIWAFFLE_API_KEY=… DESKTOP_CHARACTER_LLM_PROVIDER=openai DESKTOP_CHARACTER_LLM_API_KEY=… npm start
```

- `ANIWAFFLE_URL`: the Aniwaffle server for `ANIWAFFLE_API_KEY` (default `https://aniwaffle.com`).
- `DESKTOP_CHARACTER_LLM_PROVIDER`: a provider id from `LLM_PROVIDERS` in `src/main/agent.ts` (`openai`,
  `anthropic`, `openrouter`, `ollama`, `custom`…). `DESKTOP_CHARACTER_LLM_MODEL` is optional except for `openrouter`,
  `ollama` and `custom`; `DESKTOP_CHARACTER_LLM_BASE_URL` is used only by those three.
- Speech recognition has no environment variable: without a key in Settings you can only type.
- `DESKTOP_CHARACTER_LOG_LEVEL`: LiveKit's log level (default `warn`).
- `npm start` and an installed Lumi share the same `settings.json` and run only one copy at a time: quit the installed
  Lumi first, or `npm start` exits right away.

### Tests

```bash
npm test                        # offline tests
ANIWAFFLE_API_KEY=… npm test    # also the live tests, which synthesize a few short lines with your key
```

The live tests run the whole voice loop without Electron: real Waffle TTS, a local mock LLM and speech recognition
(including a fake Soniox), and a fake window that plays the audio in real time. They cover a typed reply, typing over
her, push-to-talk, cutting her off during a call, and her own echo not cutting her off.

### Building

```bash
npm run dist:mac -- -c.mac.notarize=false
```

This makes an arm64 DMG and ZIP in `release/`, signed if your keychain has a Developer ID certificate. Official
releases are built by `.github/workflows/release.yml` from version tags.

Installed copies check for updates 10 seconds after launch and every 6 hours, download them in the background, and
install them when you quit Lumi. To try an installed copy against a local update feed:

```bash
DESKTOP_CHARACTER_UPDATE_FEED_URL=http://localhost:8080 "/Applications/Aniwaffle Desktop Character.app/Contents/MacOS/Aniwaffle Desktop Character"
```

## Make it your own character

You can replace Lumi with your own character using aligned expression PNGs and optional green-screen motion clips.
Point `scripts/build-lumi.py` (and `scripts/build-clips.py` if adding clips, or set `assets/lumi/clips/clips.json` to
`{}` for still-only mode) at your own artwork folder and adapt the face/mouth coordinates to your character. See
[docs/CUSTOM_CHARACTER.md](docs/CUSTOM_CHARACTER.md) for copy-paste image/video generation prompts, and
[AGENTS.md](AGENTS.md) for the step-by-step coding-agent playbook.

## Artwork and licenses

Lumi's artwork (`assets/lumi/`) is © Narya.ai Inc., all rights reserved, and is not licensed for use outside this app.

Third-party components and their licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
