# Bring Your Own Character

Every character in Aniwaffle Desktop Character is a self-contained folder under `assets/characters/<id>/`. Drop a new folder in, restart the app, and it appears automatically in **Settings → Character** with no code changes required.

Compare the two built-in examples in this repo:
- **`assets/characters/yukino/`**: lightweight still-only pack (base pose + 5 expression layers, ~780 KB, zero video clips).
- **`assets/characters/lumi/`**: full showcase pack (base pose + 7 expression layers + 11 transparent motion clips).

Follow these 3 steps in one continuous coding-agent session to customize everything from voice and personality to your own artwork and optional gesture animations.

---

## Step 1: Set up the app and customize voice, model & personality

Start by setting up the app locally and picking your Aniwaffle voice, Mono or Stereo audio, AI model, speaking language, and personality:

> Clone https://github.com/NaryaAI/aniwaffle-desktop-character and read AGENTS.md.
>
> Help me get it running locally and customize it for me:
> - Personality & language: [e.g. a warm study buddy who speaks casual English or Japanese]
> - Voice: [help me pick an Aniwaffle voice, or switch to Stereo for spatial whispers]
> - AI model: [e.g. OpenAI, Anthropic, or Gemini]
>
> Launch the app once it's ready so I can start chatting.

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

Continue in the same chat and attach one standing picture. Your agent creates matching expressions, removes the background, and adds her to Settings:

> Now help me add my own character using the image I attached. Her name is [Name].
>
> Create her matching expressions (talking, blinking, laughing, excited), add her to the app so she shows up in Settings, check that the cutout and alignment look clean, and launch the app for me to try.

### Example: Yukino (1 standing image → expressions)

| Input | Output (sample expressions) |
| :---: | :---: |
| <img src="yukino-single-input.jpg" height="260" alt="Single standing illustration of Yukino attached in chat"><br><sub>One standing picture of Yukino attached in the chat.</sub> | <img src="yukino-output-2up.png" height="260" alt="Yukino transparent talking smile and excited starry-eye expressions"><br><sub>Background removed with matching expressions (talking, blinking, laughing, starry eyes), plus avatar and tray icon ready in Settings.</sub> |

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

Skip this if still expressions are enough (like built-in `yukino`). To add animated hand gestures too, continue in the same chat:

> Now help me add some animated gestures (like waving hello and nodding) for [Name].
>
> First export a green-screen reference image of her and give me the prompts to generate short waving and nodding clips in a video generator. Once I send you the generated videos, remove the green screen, hook them up with her lip-sync and expressions, and launch the app.

### Example: Yukino greeting wave

| 1. Green-screen still | 2. Generated video | 3. Final desktop result |
| :---: | :---: | :---: |
| <img src="yukino-clip-still.jpg" height="250" alt="Yukino green-screen reference still exported for video generation"><br><sub>Reference still exported from Yukino's standing image, ready for a video generator.</sub> | <img src="yukino-clip-green.gif" height="250" alt="Short waving video of Yukino on a green screen generated from the reference still"><br><sub>Short waving clip generated using the still as both first and last frame.</sub> | <img src="yukino-clip-result.gif" height="250" alt="Looping preview of Yukino waving on a transparent background with live lip-sync"><br><sub>Background removed, waving smoothly on desktop while live lip-sync follows her face.</sub> |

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
