# Bring Your Own Character

Every character in Aniwaffle Desktop Character is a self-contained folder under `assets/characters/<id>/`. Drop a new folder in, restart the app, and it appears automatically in **Settings → Character** with no code changes required.

Compare the two built-in examples in this repo:
- **`assets/characters/yukino/`**: lightweight still-only pack (base pose + 5 expression layers, ~780 KB, zero video clips).
- **`assets/characters/lumi/`**: full showcase pack (base pose + 7 expression layers + 11 transparent motion clips).

Follow these 3 steps in one continuous coding-agent session to customize everything from voice and personality to your own artwork and optional gesture animations.

---

## Step 1: Set up the repo and customize voice, model & personality

Start by cloning the repo and tuning everything outside the artwork (Aniwaffle voice, Mono or Stereo TTS, LLM, speaking language, and personality):

```text
Clone https://github.com/NaryaAI/aniwaffle-desktop-character and read AGENTS.md.

Help me set it up locally and customize the voice, model, and personality:
- Personality & speaking language: [e.g. warm study buddy who speaks casual English or Japanese]
- Voice & TTS model: [help me pick an Aniwaffle voice, or switch to Stereo for spatial whispers]
- LLM: [e.g. OpenAI / Anthropic / Gemini]

Run the tests and launch the app so I can chat right away.
```

You can also change all of these live in the app's **Settings** window anytime. If you want defaults baked into the repo, here is where each setting lives:

| Setting | Where to edit | Values / Notes |
| --- | --- | --- |
| Character name, default voice & default persona | `assets/characters/<id>/character.json` | `name`, `defaultVoiceId` (copy any voice ID from Studio Voices or `GET /v1/voices`, e.g. `builtin_voice_065` for Yukino), `defaultPersona` (personality + speaking language) |
| Default Aniwaffle TTS model | `DEFAULTS.aniwaffle.model` in `src/main/main.ts` | `waffle:0.1-flash-preview` (Mono Flash), `waffle:0.1-preview` (Mono), or `waffle:0.1-stereo-preview` (Stereo spatial audio, automatically enables `<left:near>` / `<right:near>` / `<center>` tags) |
| Default Aniwaffle server | `DEFAULTS.aniwaffle.baseUrl` in `src/main/main.ts` | `https://aniwaffle.com` or `https://jp.aniwaffle.com` |
| Default LLM provider & model | `DEFAULTS.llm` in `src/main/main.ts` (`LLM_PROVIDERS` in `src/main/agent.ts`) | `openai` (`gpt-4.1-mini`), `anthropic` (`claude-haiku-5-5`), `gemini` (`gemini-3.5-flash`), `xai` (`grok-4.20-0309-non-reasoning`), `groq` (`openai/gpt-oss-120b`), or another model ID from that provider |
| Default speech recognition | `DEFAULTS.asr` in `src/main/main.ts` | `soniox`, `openai`, `groq`, or `none` (typing only) |

---

## Step 2: Add your own character from one image

Continue in the same coding-agent session and attach one standing character illustration:

```text
Now let's add my own character using the image I attached. Her name is [Name].

Follow AGENTS.md and docs/CUSTOM_CHARACTER.md to generate the matching expression layers (lip-sync, blink, laugh, sparkle), build her character pack with scripts/build-character.py, verify the cutout and alignment, and launch the app so I can select her in Settings.
```

### Real example: Yukino (Input → Output)

**Input:** 1 standing illustration of Yukino attached with her name.
**Output:** `assets/characters/yukino/` (~780 KB, 0 video clips): transparent `neutral.webp`, 5 auto-aligned expression layers (`mouth-open`, `smile-open`, `proud`, `laugh`, `sparkle`), `layers.json`, `character.json`, full-head `avatar.png`, and head-only `tray.png`/`tray@2x.png`.

| Input (1 standing image) | Output (sample transparent layers) |
| :---: | :---: |
| <img src="yukino-single-input.jpg" height="260" alt="Single standing illustration of Yukino"> | <img src="yukino-output-2up.png" height="260" alt="Yukino transparent smile-open lip-sync layer and sparkle happy expression layer"> |

### Fast 1-image command vs. full 6-image expression pack

```bash
pip install pillow numpy

# Works immediately from 1 standing image (transparent PNG or solid/green background):
python3 scripts/build-character.py --src path/to/character.png --name "Miko" --preview /tmp/preview.png

# Or from a folder with neutral + aligned expression edits (same setup as Yukino):
python3 scripts/build-character.py --src path/to/miko-art/ --name "Miko" --preview /tmp/preview.png
```

| File (`.png`/`.jpg`/`.webp`) | What changes | Triggered by |
| --- | --- | --- |
| `neutral` *(required)* | Front-facing standing pose, relaxed closed smile | Idle pose & closed mouth |
| `mouth-open` | Mouth slightly open in a relaxed speaking shape | Half-volume lip-sync |
| `smile-open` | Happy open-mouth smile while speaking | Full-volume lip-sync |
| `blink` *(or `proud`)* | Both eyes gently closed in a warm smile, mouth closed | Natural blinking & `<embarrassed>` |
| `laugh` | Eyes squeezed shut happily + soft cheek blush, mouth closed | `[laughing]` |
| `sparkle` | Bright starry sparkling eyes + soft cheek blush, mouth closed | `<happy>` lines ending in `！` |

Optional extras: `surprised` (`<surprised>`) and `startled` (`[gasping]` / `<surprised><shouting>`). Any omitted layer is safely skipped.

#### Prompting tips: turning a character drawing into `neutral` on green screen

```text
Front-facing thigh-up standing anime portrait of the exact character from the
reference image, keeping the exact hairstyle, accessories, eye color, and outfit.
Centered vertically with ~10% headroom above the hair/buns, arms relaxed at her
sides, looking directly forward with a gentle closed-mouth smile.
Clean crisp anime cel-shaded lineart. Placed on a completely flat solid chroma-key
bright green (#00FF00) background with zero gradients, shadows, or text.
```

#### Prompting tips: generating pixel-locked expressions from `neutral`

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

---

## Step 3: Add waving & nodding motion clips (optional)

Skip this if still layers are enough (like built-in `yukino`). To add animated hand gestures, continue in the same session:

```text
Now help me add optional motion clips (hello, nod, cheer, bye) for [Name].

Follow docs/CUSTOM_CHARACTER.md:
1. Export a flat #00FF00 green-screen reference still from her neutral pose using scripts/build-clips.py --export-still.
2. Walk me through generating the clips in a First+Last-Frame video model (Seedance, Kling, Hailuo/MiniMax, Wan, Veo, or Runway) with the prompts and rules (same still for First and Last Frame, 3:4 portrait, 4-5s, audio off, flat #00FF00 green, locked camera, hands inside frame, mouth closed and face unobstructed).
3. Once I save the videos in [path/to/videos/], run scripts/build-clips.py, verify lost == 0 and clean closed-mouth frames, run npm test, and launch the app.
```

### Real example: Yukino greeting wave (Input → Output → Final effect)

| 1. Input (`--export-still` + prompt) | 2. Output (`scripts/build-clips.py`) | 3. Final effect (wave + live lip-sync) |
| :---: | :--- | :---: |
| <img src="yukino-clip-still.jpg" height="250" alt="Yukino flat green-screen reference still"> | `assets/characters/yukino/clips/`<br>• `hello.webm` (672 KB, VP9 + alpha)<br>• `clips.json` (120 frames, `lost: 0`)<br><br>Green screen keyed, closed mouth cleaned per frame, and face transform tracked for live mouth overlays. | <img src="yukino-clip-result.gif" height="250" alt="Yukino waving on a transparent background with live lip-sync"> |

### Exact commands & video rules

1. **Export the flat `#00FF00` green-screen reference still**:
   ```bash
   python3 scripts/build-clips.py --character yukino --export-still /tmp/yukino-still.png
   ```
2. **Recommended video models & settings** (any **First + Last Frame** model such as **Seedance, Kling, Hailuo/MiniMax, Wan, Veo, or Runway**):
   - **First Frame AND Last Frame:** upload the exact same `still.png` for both so every clip begins and ends cleanly in the resting pose.
   - **Aspect ratio & duration:** `3:4` portrait, `4–5 seconds`, audio off.
   - **Quality rules:** flat `#00FF00` green with no shadows or gradients, locked static camera, hands and elbows stay inside the frame, keep her mouth gently closed and never cover her face, keep lighting and palette consistent.
3. **Shared video prompt prefix**:
   ```text
   Flat solid chroma-key bright green (#00FF00) background with no shadows,
   gradients, or lighting falloff. Locked static camera with no zoom, pan, or tilt.
   Keep the exact same character design, proportions, hair, outfit, and lighting
   from the reference frame. Keep elbows tucked close so hands and fingers stay
   inside the frame. Keep her mouth gently closed and never cover her face.
   ```
4. **Starter gesture prompts** (save as `<gesture>.mp4`):
   - **`hello.mp4`**: `Raise one hand beside her shoulder and wave warmly with an open palm while keeping the other arm relaxed at her side, then return cleanly to the resting pose.`
   - **`nod.mp4`**: `Keep both arms relaxed at her sides. Lean slightly forward and give two gentle friendly nods, then return to the resting pose.`
   - **`point.mp4`**: `Lift one hand beside her cheek with the index finger pointing upward while keeping the other arm relaxed down, then lower the hand back to rest.`
   - **`cheer.mp4`**: `Raise one hand in front of her chest into a small energetic fist pump with a cheerful nod while the other arm stays down, then return to rest.`
   - **`bye.mp4`**: `Raise one hand beside her face and wave goodbye happily with a slight head tilt while the other arm stays down, then lower the hand back to rest.`
5. **Process into your character pack**:
   ```bash
   pip install opencv-python-headless pillow numpy   # plus ffmpeg with libvpx-vp9
   python3 scripts/build-clips.py --character yukino --clips-dir path/to/clips/
   ```
   Check that `lost == 0` in the printed report and visually inspect several decoded frames before shipping. See [`assets/characters/lumi/clips/`](../assets/characters/lumi/clips/) for a complete 11-clip reference pack.
