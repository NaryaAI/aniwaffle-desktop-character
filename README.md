# Aniwaffle Desktop Character

An expressive AI character that lives on your desktop. Type or talk to her: she replies with **Aniwaffle TTS** voice acting (emotions, laughter, whispers, spatial audio) and acts out her lines with lip-sync, expressions, and optional hand gestures.

The app runs locally on **macOS (Apple Silicon)** and **Windows (x64)**. It connects only to Aniwaffle, the LLM and speech-recognition providers you add keys for, and (for installed builds) the app's auto-update feed.

It ships with two built-in characters you can switch between in Settings:
- **Lumi** (`assets/characters/lumi/`): full example with aligned expression layers and 11 motion gesture clips.
- **Yukino** (`assets/characters/yukino/`): lightweight still-only starter pack (1 base illustration and 5 expression layers, zero video clips) showing how easy it is to add your own character.

<img src="docs/lumi-speaking.png" width="240" alt="Desktop character answering in a speech bubble"> <img src="docs/settings.png" width="320" alt="The Settings window">

## Download or run from source

Download the signed installer for macOS (`.dmg`) or Windows (`.exe`) from the [latest release](https://github.com/NaryaAI/aniwaffle-desktop-character/releases/latest), or run from source with Node.js 24:

```bash
npm install
npm start
```

## Setup

On first launch, click **Open Settings** and configure:

- **Character:** switch between built-in characters (**Lumi**, **Yukino**) or any custom character pack you add under `assets/characters/`.
- **Voice · Aniwaffle:** paste your API key (create one at `aniwaffle.com/app/keys`), choose `aniwaffle.com` or `jp.aniwaffle.com`, and pick any Aniwaffle TTS voice and model.
- **Brain · LLM:** choose OpenAI, Anthropic, Google Gemini, xAI, or Groq and add your API key.
- **Ears · Speech recognition:** choose Soniox, OpenAI, Groq, or **None (typing only)**.
- **Persona:** edit who the character is right inside Settings (no code needed). Whatever persona you write, the app automatically appends Aniwaffle TTS emotion-tag rules and on-screen acting cues.

Keys are stored locally in `settings.json` inside the app's user-data folder (user-readable only) and are never displayed back in plain text.

The Settings UI supports **EN | 日本語** (top-right toggle) and defaults to your OS language.

## Using the character

- **Move & type:** hover to reveal the input bar, click the character to type, or drag her anywhere on screen. Transparent pixels click straight through to windows behind her.
- **Hold to speak:** click the character and hold `Space` while the input box is empty, then release to send. From any other app, press `⌥⇧Space` (`Alt+Shift+Space` on Windows) to start talking and press it again to send.
- **Live call:** click the phone button for hands-free voice chat. Talk anytime; speaking while she talks naturally interrupts her.
- **Tray / menu bar:** Hide or Show the character, open Settings, or Quit. On macOS, the app hides its Dock icon while Settings is closed so the character can stay above full-screen windows; opening the app again from Finder or Spotlight brings her back and opens Settings.

## Add your own character

You can drop any character illustration into this app, starting from **a single image** (for breathing, talking, and body reactions immediately) or a small folder of **aligned expression images** (for lip-sync, blinking, laughing, and sparkle eyes), with optional green-screen gesture videos.

Every character pack lives in its own folder under `assets/characters/<id>/` and is **auto-discovered in Settings → Character** with zero code edits.

```bash
# Start from a single standing image (transparent PNG or solid/green background):
python3 scripts/build-character.py --src path/to/character.png --name "Miko" --preview /tmp/preview.png

# Or from a folder containing neutral + expression edits (mouth-open, smile-open, blink, laugh, sparkle):
python3 scripts/build-character.py --src path/to/miko-art/ --name "Miko" --preview /tmp/preview.png
```

Then restart the app (`npm start`) and select your character in **Settings → Character**.

Built-in example (`assets/characters/yukino/`, generated from 6 images with zero video clips):

<img src="docs/yukino-example.png" width="760" alt="Yukino character pack preview showing neutral, mouth-open, smile-open, proud (blink), laugh, sparkle, and avatar + tray">

- Real Yukino walkthrough, artwork/video prompts, and voice/model/persona configuration: [`docs/CUSTOM_CHARACTER.md`](docs/CUSTOM_CHARACTER.md)
- Step-by-step playbook for coding agents: [`AGENTS.md`](AGENTS.md)

## How it works

- `src/main/agent.ts` + `src/main/waffle-tts.ts`: runs the local voice-agent loop (STT → LLM → streaming Aniwaffle TTS over `/v1/tts/stream`) inside Electron's main process with interruption handling and turn history.
- `src/main/characters.ts`: auto-discovers every character pack under `assets/characters/<id>/` (`character.json`, `layers.json`, optional `clips/clips.json`).
- `src/shared/beats.ts`: synchronizes subtitles, barge-in cutoffs, and facial reactions to the spoken pacing of Aniwaffle TTS.
- `src/renderer/character.*`: transparent, always-on-top desktop stage that drives loudness lip-sync (`mouth-open`, `smile-open`), natural blinking (`proud`), emotion-tag faces (`laugh`, `sparkle`, `surprised`, `startled`), body motion (`hop`, `shy`, `whisper`, `shout`), and optional VP9 alpha gesture clips (`clips/*.webm`).
- `src/renderer/settings.*`: Settings window for switching characters, voices, models, providers, language, and persona.

## Development & tests

```bash
npm test                        # TypeScript check + offline unit tests
ANIWAFFLE_API_KEY=… npm test    # also runs live Aniwaffle TTS + voice-loop tests
npm start                       # compile TypeScript and launch locally
```

Environment variables can stand in for unset Settings keys during development:

```bash
ANIWAFFLE_API_KEY=… DESKTOP_CHARACTER_LLM_PROVIDER=openai DESKTOP_CHARACTER_LLM_API_KEY=… npm start
```

- `ANIWAFFLE_URL`: overrides the Aniwaffle server for `ANIWAFFLE_API_KEY` (default `https://aniwaffle.com`).
- `DESKTOP_CHARACTER_LLM_PROVIDER`: one of `openai`, `anthropic`, `gemini`, `xai`, `groq`. Optional: `DESKTOP_CHARACTER_LLM_MODEL`.
- `npm start` and an installed copy share `settings.json` and enforce a single instance. Quit any installed copy before running `npm start`.

### Packaging & auto-updates

Official signed releases for macOS (Developer ID + notarization) and Windows (Azure Trusted Signing) are built automatically from `v*` tags via `.github/workflows/release.yml`, and publish update feeds to `storage.googleapis.com/aniwaffle-desktop-character-releases`. Installed builds check for updates in the background and install on quit.

Local unsigned builds:

```bash
npm run dist:mac -- -c.mac.notarize=false
npm run dist:win
```

## Artwork and licenses

The built-in character artwork for **Lumi** (`assets/characters/lumi/`) and **Yukino** (`assets/characters/yukino/`) is © Narya.ai Inc., all rights reserved, and is not licensed for use outside this app.

Third-party components and their licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
