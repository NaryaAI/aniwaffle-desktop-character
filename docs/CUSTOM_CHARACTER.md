# Make It Your Own Character

Every character in Aniwaffle Desktop Character is a self-contained folder under `assets/characters/<id>/`. Drop a new folder in, restart the app, and it appears automatically in **Settings → Character** with no code changes required.

Compare the two built-in examples in this repo:
- **`assets/characters/yukino/`**: minimal still-only pack (base pose + 5 expression layers, ~780 KB, zero video clips). Start here!
- **`assets/characters/lumi/`**: full showcase pack (base pose + 7 expression layers + 11 transparent motion clips).

---

## Real Walkthrough: How Built-in `yukino` Was Built

Here is the exact build that produced [`assets/characters/yukino/`](../assets/characters/yukino/) from a single character design sheet:

![Yukino character pack preview showing neutral, mouth-open, smile-open, proud (blink), laugh, sparkle, and avatar + tray](yukino-example.png)

### 1. Input folder (`yukino-art/`, 6 images on flat `#00FF00` green)
- `neutral.png`: 3:4 front-facing standing pose with relaxed closed smile
- `mouth-open.jpg`: same frame, mouth slightly open for half-volume lip-sync
- `smile-open.jpg`: same frame, happy open-mouth smile for full-volume lip-sync
- `blink.jpg`: same frame, both eyes gently closed (maps to `proud.webp` for blinking and `<embarrassed>`)
- `laugh.jpg`: same frame, eyes squeezed shut happily with soft blush (for `[laughing]`)
- `sparkle.jpg`: same frame, glowing star eyes with soft blush (for `<happy>` lines ending in `！`)

### 2. Exact command
```bash
python3 scripts/build-character.py \
  --src yukino-art/ \
  --name Yukino \
  --voice-id builtin_voice_065 \
  --persona "You are Yukino, a sweet, dreamy, and gentle desktop companion.
You speak softly with a warm, slightly playful tone and love cheering the user on.
Whatever language the user speaks, reply in casual spoken Japanese, short (1 to 3 sentences)." \
  --preview /tmp/yukino-preview.png
```

### 3. Exact output (`assets/characters/yukino/`, ~780 KB total)
```text
assets/characters/yukino/
├── neutral.webp       # 970×1280 transparent base illustration (green keyed, mint eyes/clip intact)
├── mouth-open.webp    # auto-cropped lip-sync mouth layer
├── smile-open.webp    # auto-cropped wide smile mouth layer
├── proud.webp         # auto-cropped closed-eye blink / <embarrassed> layer
├── laugh.webp         # auto-cropped [laughing] face layer
├── sparkle.webp       # auto-cropped <happy>！ star-eyes layer
├── layers.json        # auto-detected canvas size and pixel boxes for every layer
├── clips/clips.json   # {} (still-only mode, zero video clips required)
├── avatar.png         # 176×176 full uncut head + hair for Settings
├── tray.png           # 20×20 head-and-face-only menu bar icon
├── tray@2x.png        # 40×40 Retina head-and-face-only menu bar icon
└── character.json     # display name, default Aniwaffle voice ID (builtin_voice_065), default persona
```

Restart the app (`npm start`), open **Settings → Character**, and select **Yukino**. Her avatar, menu bar icon, default persona, and default voice update automatically with zero app code edits.

---

## Option A: Start with 1 image (30 seconds)

If you already have a single front-facing character illustration (transparent PNG, or on a plain solid/green background), you can bring her onto your desktop immediately:

```bash
pip install pillow numpy
python3 scripts/build-character.py \
  --src path/to/character.png \
  --name "Miko" \
  --preview /tmp/miko-preview.png
```

`build-character.py` automatically removes solid `#00FF00` green-screen or flat outer backgrounds, frames onto `970×1280`, and writes `assets/characters/miko/` ready for Settings. She will immediately breathe, speak with Aniwaffle TTS, and react with hops, leans, and scale cues.

---

## Option B: Add aligned expressions (lip-sync, blinking & emotion tags)

Place `neutral` plus any subset of expression images in one folder and re-run `scripts/build-character.py`.

### Recommended starter set (6 images, same setup as Yukino)

| File (`.png`/`.jpg`/`.webp`) | What changes | Triggered by |
| --- | --- | --- |
| `neutral` *(required)* | Front-facing standing pose, relaxed closed smile | Idle pose & closed mouth |
| `mouth-open` | Mouth slightly open in a relaxed speaking shape | Half-volume lip-sync |
| `smile-open` | Happy open-mouth smile while speaking | Full-volume lip-sync |
| `blink` *(or `proud`)* | Both eyes gently closed in a warm smile, mouth closed | Natural blinking & `<embarrassed>` |
| `laugh` | Eyes squeezed shut happily + soft cheek blush, mouth closed | `[laughing]` |
| `sparkle` | Bright starry sparkling eyes + soft cheek blush, mouth closed | `<happy>` lines ending in `！` |

Optional extras if you want them: `surprised` (wide surprised eyes for `<surprised>`) and `startled` (comic-shock blank white eyes for `[gasping]` / `<surprised><shouting>`). Any omitted layer is safely skipped.

### Prompting tips: turning a character sheet into `neutral`

If you only have a multi-view character sheet or reference drawing, generate a clean `neutral` base pose first (3:4 portrait, e.g. Nano Banana / GPT Image / Flux Kontext):

```text
Front-facing thigh-up standing anime portrait of the exact character from the
reference image, keeping the exact hairstyle, accessories, eye color, and outfit.
Centered vertically with ~10% headroom above the hair/buns, arms relaxed at her
sides, looking directly forward with a gentle closed-mouth smile.
Clean crisp anime cel-shaded lineart. Placed on a completely flat solid chroma-key
bright green (#00FF00) background with zero gradients, shadows, or text.
```

### Prompting tips: generating pixel-locked expressions from `neutral`

Pass **`neutral`** as the image reference into your image editor (keep aspect ratio identical to `neutral`) and use this locked prefix:

```text
Edit ONLY the facial expression of the character in the reference image.
Keep the EXACT same framing, camera angle, body pose, head position, hair,
outfit, lighting, and flat solid bright green (#00FF00) background pixel-for-pixel.
Do NOT shift, zoom, or rescale the character.
```

Append one target per output image:

- **`mouth-open`**: `Change ONLY her mouth to be slightly open in a relaxed natural speaking shape. Keep her eyes and eyebrows completely identical to the reference.`
- **`smile-open`**: `Change ONLY her mouth to a happy, wider open-mouth smile while speaking. Keep her eyes and eyebrows completely identical to the reference.`
- **`blink`**: `Change ONLY her eyes to be gently closed in a warm, happy curved-arc smile (both eyelids closed smoothly). Keep her closed mouth completely identical to the reference.`
- **`laugh`**: `Change ONLY her eyes to be squeezed happily shut in joyful curved laughing arcs with a soft rosy cheek blush. Keep her closed mouth completely identical to the reference.`
- **`sparkle`**: `Change ONLY her eyes to be bright, wide, sparkling with glowing four-point stars inside and add a soft rosy cheek blush. Keep her closed mouth completely identical to the reference.`
- **`surprised`** *(optional)*: `Change ONLY her eyes to wide bright surprised eyes with slightly raised eyebrows. Keep her closed mouth completely identical to the reference.`
- **`startled`** *(optional)*: `Change ONLY her eyes to comic-shock blank white eyes with tiny startled pupils. Keep her closed mouth completely identical to the reference.`

---

## Configure Voice, Models (TTS & LLM), and Persona

You can change **Character**, **Aniwaffle voice**, **Aniwaffle TTS model**, **LLM service/model**, **Speech recognition**, and **Persona** directly in the app's **Settings** window at any time.

If you want your coding agent to bake defaults directly into the repo or your character pack:

| Setting | Where to edit | Values / Notes |
| --- | --- | --- |
| Character name, default voice & default persona | `assets/characters/<id>/character.json` | `name`, `defaultVoiceId` (copy any voice ID from Aniwaffle Studio Voices or `GET /v1/voices`, e.g. `builtin_voice_065` for Yukino), `defaultPersona` (personality + speaking language, e.g. Japanese, English, or Chinese) |
| Default Aniwaffle TTS model | `DEFAULTS.aniwaffle.model` in `src/main/main.ts` | `waffle:0.1-flash-preview` (Mono Flash, fastest), `waffle:0.1-preview` (Mono), or `waffle:0.1-stereo-preview` (Stereo spatial audio, automatically enables `<left:near>` / `<right:near>` / `<center>` position tags) |
| Default Aniwaffle server | `DEFAULTS.aniwaffle.baseUrl` in `src/main/main.ts` | `https://aniwaffle.com` or `https://jp.aniwaffle.com` |
| Default LLM provider & model | `DEFAULTS.llm` in `src/main/main.ts` (`LLM_PROVIDERS` in `src/main/agent.ts`) | `openai` (`gpt-4.1-mini`), `anthropic` (`claude-haiku-5-5`), `gemini` (`gemini-3.5-flash`), `xai` (`grok-4.20-0309-non-reasoning`), `groq` (`openai/gpt-oss-120b`), or set `DEFAULTS.llm.model` to another model ID from that provider |
| Default speech recognition | `DEFAULTS.asr` in `src/main/main.ts` | `soniox`, `openai`, `groq`, or `none` (typing only) |

Note: If you already saved settings once in the app, your local `settings.json` takes precedence over code defaults until you update it in Settings (or reset the Persona field).

---

## Option C: Add motion gesture clips (optional)

If you want your character to wave, nod, point, or cheer while talking (like Lumi), you can generate short green-screen gesture videos and process them into transparent VP9 `.webm` clips.

### 1. Export your green-screen reference still

```bash
python3 scripts/build-clips.py --character miko --export-still /tmp/miko-still.png
```

### 2. Recommended video models & settings

Use any image-to-video platform that supports **First + Last Frame** mode, such as **Seedance, Kling, Hailuo (MiniMax), Wan, Veo, or Runway**:

- **First Frame AND Last Frame:** upload the exact same `/tmp/miko-still.png` for both. This forces every gesture to begin and finish in her exact resting pose with no jump when returning to stills.
- **Aspect ratio:** `3:4` portrait (matching `neutral.webp`).
- **Duration:** `4–5 seconds` per gesture.
- **Audio:** off / muted (the app plays live Aniwaffle TTS).

### 3. Quality checklist (what to avoid)

- **Flat `#00FF00` background only:** reject clips with shadows, gradients, vignettes, or floor lighting on the green screen, which leave green fringes after keying.
- **Locked static camera:** reject clips with camera zoom, pan, tilt, or framing drift.
- **Keep hands inside the frame:** wide gestures whose elbows or fingers cross the left/right edges will look clipped on the desktop.
- **Closed mouth & unobstructed face:** the app overlays live lip-sync mouths onto her tracked face; reject clips where her mouth opens wide or her hand passes directly in front of her mouth/eyes.
- **Consistent lighting and palette:** avoid heavy lighting shifts or outfit color drift compared to `still.png`.

### 4. Shared video prompt prefix

```text
Flat solid chroma-key bright green (#00FF00) background with no shadows,
gradients, or lighting falloff. Locked static camera with no zoom, pan, or tilt.
Keep the exact same character design, proportions, hair, outfit, and lighting
from the reference frame. Keep elbows tucked close so hands and fingers stay
inside the frame. Keep her mouth gently closed and never cover her face.
```

### 5. Starter gesture clips (name files `<gesture>.mp4`)

- **`hello.mp4`**: `Raise one hand beside her shoulder and wave warmly with an open palm while keeping the other arm relaxed at her side, then return cleanly to the resting pose.`
- **`nod.mp4`**: `Keep both arms relaxed at her sides. Lean slightly forward and give two gentle friendly nods, then return to the resting pose.`
- **`point.mp4`**: `Lift one hand beside her cheek with the index finger pointing upward while keeping the other arm relaxed down, then lower the hand back to rest.`
- **`cheer.mp4`**: `Raise one hand in front of her chest into a small energetic fist pump with a cheerful nod while the other arm stays down, then return to rest.`
- **`bye.mp4`**: `Raise one hand beside her face and wave goodbye happily with a slight head tilt while the other arm stays down, then lower the hand back to rest.`

### 6. Process clips into your character pack

```bash
pip install opencv-python-headless pillow numpy   # plus ffmpeg with libvpx-vp9
python3 scripts/build-clips.py \
  --character miko \
  --clips-dir path/to/miko-clips/
```

`build-clips.py` reads `assets/characters/miko/neutral.webp` and `layers.json` automatically, tracks the face frame by frame, ensures a clean closed mouth across every frame so live lip-sync overlays stay crisp, keys the green screen, color-matches to `neutral.webp`, and writes transparent VP9 `.webm` clips plus `clips/clips.json`. Check that `lost == 0` in the printed report and visually inspect a few decoded frames before shipping.

---

## Hand it to your coding agent

Clone this repo and paste this into your coding agent (along with your character image):

```text
Clone https://github.com/NaryaAI/aniwaffle-desktop-character and read AGENTS.md and docs/CUSTOM_CHARACTER.md.

Add my character to the app using the image I attached (or at [image path]) and configure her defaults:
- Name: [Character Name]
- Personality & speaking language: [e.g. warm, cheerful, speaks casual Japanese / English]
- Aniwaffle voice ID (optional): [paste voice ID from Studio Voices, or keep default]
- TTS & LLM models (optional): [e.g. Waffle Stereo 0.1 Preview + OpenAI gpt-4.1-mini / Anthropic / Gemini]

Follow AGENTS.md (using assets/characters/yukino/ as the reference pack) to:
1. Build her character pack under assets/characters/ with scripts/build-character.py (generate or give me the prompts for the 5 aligned expressions: mouth-open, smile-open, blink, laugh, sparkle).
2. Configure her default voice, persona, and any requested TTS/LLM model defaults.
3. Inspect the generated preview sheet for clean cutout edges, aligned overlays, and an uncut head avatar/tray icon.
4. Run npm test and launch the app so I can select her in Settings.
```
