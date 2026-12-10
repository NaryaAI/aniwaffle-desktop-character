# Aniwaffle Desktop Character Demo

Lumi, Aniwaffle's mascot, lives in the bottom-right corner of your screen. You can type to her or talk to her. Her voice
is Aniwaffle's Waffle TTS; the LLM and the speech recognition are services you pick and pay for with your own keys. The
whole app runs on your computer. It connects only to Aniwaffle, the services you add keys for, and (installed copies)
Aniwaffle's update feed on storage.googleapis.com.

macOS on Apple Silicon for now.

<img src="docs/lumi-speaking.png" width="240" alt="Lumi on the desktop, answering in a speech bubble"> <img src="docs/settings.png" width="320" alt="The Settings window">

## Run it

```bash
npm install
npm start
```

On first launch Lumi tells you what's missing; click "Open Settings" and fill in:

- **Voice · Aniwaffle:** an API key (create one at aniwaffle.com/app/keys), the server, a voice and a model. The voice
  list appears once the key works.
- **Brain · LLM:** OpenAI, Anthropic, Google Gemini, xAI, OpenRouter, Groq, DeepSeek, Ollama on your own computer, or
  any other OpenAI-compatible API.
- **Ears · Speech recognition:** Soniox, OpenAI or Groq, or none (typing only).
- **Persona:** by default Lumi answers in short, casual spoken Japanese, whatever language you use. The persona is
  written in English so it's easy to edit. Whatever you write, Lumi also gets the rules for Waffle's emotion tags and a
  list of the tags she can act out on screen (`ACTING_RULES` in `src/main/agent.js`), so she uses them.

Keys are saved in `settings.json` in the app's data folder, readable only by your macOS account. Lumi doesn't use the
keychain, so macOS never asks for keychain access. Settings only ever shows a saved key as "Saved".

The app speaks English or Japanese: the EN | 日本語 switch at the top right of Settings changes Settings, Lumi's input
bar and the menu bar menu at once. The choice is saved in the same `settings.json`; on first launch it follows your
Mac's preferred language (Japanese → 日本語, anything else → EN). All the text is in `src/shared/i18n.js`, with the
same keys in both languages (`test/i18n.test.js` checks). This is only the app's language: what Lumi speaks is up to
her persona.

### Using Lumi

- Move the mouse over Lumi and her input bar appears; click her to start typing. Drag her to move her. Clicks on the
  transparent parts of the window go through to whatever is behind it.
- **Talk:** click her, then hold Space while the input box is empty, and let go to send. (Lumi's window doesn't take
  the keyboard until you click it.) (With text in the box, Space types a space.
  There is no mic button.) From any other app, press ⌥⇧Space (Option+Shift+Space) to start talking and press it again
  to send. Electron's global shortcuts only see the key going down, not up, so this one can't be held; if you don't
  press it again, it sends after 60 seconds.
  - With OpenAI or Groq, the audio you held (16 kHz) is sent for recognition in one piece when you
    let go. The text shows as "You: …", just like typed text, and goes to Lumi the same way. These services only
    return text once they hear a pause, and LiveKit's push-to-talk turn drops text that arrives after you let go, so
    this doesn't go through LiveKit. Pressing the key opens the connection to the service, so with Groq the text is
    there about 0.9 s after you let go.
  - Soniox returns words while you talk, so it goes through LiveKit as usual.
- **Call:** the phone button starts hands-free mode. Talk whenever you like; talking while she speaks cuts her off.
  The exception is the first 3 seconds she speaks after a call starts: LiveKit is warming up its echo cancellation and
  ignores your voice.
  - With Soniox, only words cut her off: a cough, typing, or her own voice coming back through your speakers doesn't.
    Soniox (`stt-rt-v6`) is also told the words she is saying as they play, to tell her echo apart from you.
  - OpenAI and Groq only return text after you stop, so any sound cuts her off. Use headphones if
    your speakers are on.
- **Menu bar:** the round Lumi icon has three items: Hide / Show Lumi, Settings…, Quit Lumi.

### Development without Settings

Settings only offers the aniwaffle.com and jp.aniwaffle.com servers, so a dev key goes in environment variables.
They stand in for Settings, but only while Settings has no key for that part:

```bash
ANIWAFFLE_API_KEY=… ANIWAFFLE_URL=https://dev.aniwaffle.com \
DESKTOP_CHARACTER_LLM_PROVIDER=openai DESKTOP_CHARACTER_LLM_API_KEY=… npm start
```

- `ANIWAFFLE_URL` is the Aniwaffle server for `ANIWAFFLE_API_KEY` (a dev key needs dev.aniwaffle.com).
- `DESKTOP_CHARACTER_LLM_PROVIDER` is a provider id from `LLM_PROVIDERS` in `src/main/agent.js` (`openai`,
  `anthropic`, `openrouter`, `ollama`, `custom`…). `DESKTOP_CHARACTER_LLM_MODEL` is optional except for `openrouter`,
  `ollama` and `custom`; `DESKTOP_CHARACTER_LLM_BASE_URL` is used only by those three.
- There is no environment variable for speech recognition: without a key in Settings you can only type, and the call
  button stays off.
- `DESKTOP_CHARACTER_LOG_LEVEL` sets LiveKit's log level (default `warn`).
- `npm start` and an installed Lumi share `~/Library/Application Support/Lumi/settings.json` and allow only one copy
  at a time: quit the installed Lumi first, or `npm start` exits right away. Keys saved in Settings, by either copy,
  switch off the matching environment variables.

## How it works

- `src/main/agent.js`: the conversation. LiveKit Agents JS's `AgentSession` runs right inside Electron's main process,
  without any LiveKit server. The microphone and playback reach the window over IPC. The framework handles
  interruptions, turns and voice activity detection, except push-to-talk with OpenAI and Groq (see above). When she is cut off, only the part she actually said goes into the conversation history, so the LLM sees
  that on the next turn.
- `src/main/waffle-tts.js`: the Waffle TTS plugin for LiveKit, over Aniwaffle's streaming WebSocket
  (`/v1/tts/stream`). It sends one finished sentence at a time, each with a flush, and opens the next connection
  ahead of time.
- `src/shared/beats.js`: estimates how far she has got, at Waffle's pace (a kana is one beat, a kanji two, about 5.5
  beats a second). Subtitles appear at that pace, an interruption cuts her reply at that point, and her face follows
  the Waffle tag she has reached.
- `src/renderer/character.*`: Lumi's window. It is transparent, always on top and lets clicks through where she isn't.
  Her mouth follows the loudness of her voice (closed, half open, wide open) and she blinks.

  When she reaches a Waffle tag in her reply, her face and posture change; her mouth keeps following her voice:
  - `<surprised>`: wide eyes and a small jolt back. Together with `<shouting>`: blank white eyes (a comic startle).
  - `[gasping]`: blank white eyes and a jolt back (0.7 s).
  - `[laughing]`: eyes squeezed shut, blushing, two little hops (0.9 s).
  - `<happy>`: a hop; star eyes when the sentence ends with "！".
  - `<embarrassed>`: eyes closed in a smile, leaning to one side.
  - `<whispering>`: she comes a little closer. `<shouting>`: she gets a little bigger.
  - Other tags (sad, angry, afraid, sighing, crying…) are acted by her voice only: there are no drawings for them yet.
  - She goes back to her usual face as soon as she is cut off, paused or done. With "Reduce motion" turned on in
    macOS, she doesn't hop, lean or grow; only her slow breathing remains.

  While she talks she also makes Larissa's 11 gestures. `src/shared/gestures.js` picks one for the sentence she is
  saying; each starts and ends in her standing pose, so they follow one another:
  - Greetings (やっほー, こんにちは, hi…) get a wave; goodbyes (またね, バイバイ, bye…) a big wave. A wave has to
    match its sentence, so the gesture before it may run at most 1 s into that sentence; if none is short enough, she
    stands still until then.
  - `[gasping]`, or `<surprised>` together with `<shouting>`: a jolt with blank white eyes for half a second, then she
    cups her ear. `<surprised>`: she blinks and cups her ear. A question: she tilts her head and leans in, then smiles
    with her eyes closed. "わたし / I / 我": hand on her chest. `<happy>` or "！": a small fist pump.
  - Other sentences take turns between a nod, a raised finger, "one more thing" and showing a size with her hands,
    never the same one twice in a row.
  - During a gesture her mouth still follows her voice, and tag faces (surprised, eyes closed in a smile…) still show:
    on every frame the window places her mouth and eyes where her face is in the clip (`clips.json`). The next gesture
    is loaded in a second player before the switch, so she never flashes back to the still picture in between.

  When she isn't talking: when you start talking she cups her ear or leans in with a nod (at most once every 8 s); she
  waves when a call starts and waves goodbye when it ends. With "Reduce motion" on, there are no gestures.
- `src/renderer/settings.*`: the Settings window. It has no system title bar; the page draws its own 52 px bar, which
  moves the window, with the macOS window buttons on its left.

## Tests

```bash
npm test
ANIWAFFLE_API_KEY=… npm test   # also the live tests; add ANIWAFFLE_URL=https://dev.aniwaffle.com for a dev key
```

The live tests use the real Waffle TTS with a local mock LLM and mock speech recognition (including a fake Soniox).
They cover a typed reply, typing over her to cut her off, push-to-talk (letting go right as the speech ends), cutting
her off during a call, and her own voice during a call (sound without words) not cutting her off. Without a key, only
the offline tests run.

## Lumi's artwork

The source is Larissa's animated-waffle branch `larissa/aniwaffle-lumi-update-1209`, folder `docs/lumi-update/` (Git
LFS). The two scripts below rebuild everything from local copies (not in git) under `assets/lumi-source/`.

`assets/lumi/` is made from the 970×1280 pictures in `library/expressions/`. The base is `neutral`; the mouths are
`mouth-open` (half) and `smile-open` (wide). The other expressions give only eyes, brows and blush, because her mouth
always follows her voice: `proud`'s closed eyes for blinking and `<embarrassed>`, `surprised`, and the three big ones
`laugh`, `sparkle` and `startled`. To rebuild, put those eight pictures (`neutral.png`, `mouth-open.png`,
`smile-open.png`, `proud.png`, `surprised.png`, `laugh.png`, `sparkle.png`, `startled.png`) in
`assets/lumi-source/larissa-lumi-update-1209/expr/`, then (needs Pillow and numpy):

```bash
python3 scripts/build-lumi.py
```

It also makes the round menu bar icon, the Settings header picture `assets/lumi/avatar.png` and the app icon
`build/icon.png`.

`assets/lumi/clips/` are her gestures, made from Larissa's clips P01–P10 and Y01 in `docs/lumi-update/pipeline/clips/`
(the top of `scripts/build-clips.py` says which is which; P05 is her redo from her 12-09 23:59 commit). Y04 (star eyes,
finger up) isn't used: her mouth opens too wide there, and painting it out leaves a whitish smear of teeth.

How a clip is made, following Larissa's `pipeline_d.py`:
1. Track her face and paint out the mouth in the clip.
2. Put the closed mouth of the still picture in its place.
3. Remove the green screen and crop the clip to the same canvas as the still pictures.
4. Match the colours to the still picture, using the first frame. The video model draws her 7–15% darker; without
   this she would dim at the start of every gesture.
5. Cut the standing-still part at the end and save as VP9 with transparency.

`clips.json` records where her face is and how bright it is on each frame; the window uses it to put her mouth and
eyes on her moving face. To rebuild, put the clips in `assets/lumi-source/clips/` named `<id>-lip.mp4` as in her
branch, plus her still `src/first.png` in `assets/lumi-source/larissa-lumi-update-1209/src/` and the expression
pictures above, then (needs `opencv-python-headless`, numpy, and ffmpeg with libvpx-vp9):

```bash
python3 scripts/build-clips.py
```

## Packaging and releases

Build locally (signed if your keychain has a Developer ID certificate):

```bash
npm run dist:mac -- -c.mac.notarize=false
```

To release: on main, run `npm version patch|minor|major`, then `git push --follow-tags`. When a tag `vX.Y.Z` matches
the `package.json` version and is on main, `.github/workflows/release.yml` builds the arm64 DMG and ZIP of a signed,
notarized app, puts the release on the update feed, and publishes the DMG on GitHub Releases. A beta
(`npm version prerelease --preid beta`, tag `vX.Y.Z-beta.N`) only makes a GitHub pre-release; the update feed carries
stable versions only. Running the workflow by hand (Run workflow on the Actions tab) makes an unsigned test build and
publishes nothing. The repository needs the same Actions
secrets as companion-desk: `BUILD_CERTIFICATE_BASE64`, `P12_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`,
`APPLE_TEAM_ID`.

## Updates

Same approach as waffle-vtuber's Streamer Assistant, ported through companion-desk. Keep `src/main/updater.cjs`,
`patches/electron-updater+6.8.9.patch` and `.github/scripts/publish-update-feed.mjs` in step with their counterparts
there:

- Only installed copies update. Lumi checks 10 seconds after launch and every 6 hours after that, and downloads a new
  version in the background.
- A downloaded version installs when you quit Lumi, so the next launch is the new one. Until then, hovering over the
  menu bar icon says "is ready: it installs when Lumi quits". The menu has no update items.

The update feed is the public GCS bucket `aniwaffle-desktop-character-releases`
(`https://storage.googleapis.com/aniwaffle-desktop-character-releases`, set in `build.publish` in `package.json` and
built into the app). Only tagged releases can write to it:
- **Login:** GitHub signs in to Google Cloud with Workload Identity. The provider `github/aniwaffle-desktop-character`
  accepts only this repository's tags, and the service account `aniwaffle-desktop-character@brewly-390102` can write
  only this bucket.
- **Upload:** `.github/scripts/publish-update-feed.mjs` uploads each versioned ZIP, DMG and blockmap once, never
  replacing one. It updates `latest-mac.yml` last, and only ever to a newer version.

Don't change the bucket by hand.

To test an installed copy against a local feed, start it from a shell with the feed URL set:

```bash
DESKTOP_CHARACTER_UPDATE_FEED_URL=http://localhost:8080 /Applications/Lumi.app/Contents/MacOS/Lumi
```

Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Next

- A Windows version.
- Working with [Catchlight](https://github.com/hyperlogue/catchlight) (phase 2).
