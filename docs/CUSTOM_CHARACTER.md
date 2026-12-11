# Make It Your Own Character

Every character in Aniwaffle Desktop Character is a self-contained folder under `assets/characters/<id>/`. Drop a new folder in, restart the app, and it appears automatically in **Settings → Character** with no code changes required.

Compare the two built-in examples in this repo:
- **`assets/characters/yukino/`**: minimal still-only pack (base pose + 5 expression layers, ~780 KB, zero video clips). Start here!
- **`assets/characters/lumi/`**: full showcase pack (base pose + 7 expression layers + 11 transparent motion clips).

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

`build-character.py` automatically:
1. Removes solid `#00FF00` green-screen or flat outer backgrounds.
2. Frames the character cleanly onto `970×1280` with uncut head/hair.
3. Creates `assets/characters/miko/` with `neutral.webp`, `layers.json`, `clips/clips.json` (`{}`), `avatar.png`, `tray.png`, `tray@2x.png`, and `character.json`.

Run `npm start`, open **Settings → Character**, and pick **Miko**. She will already breathe, speak with Aniwaffle TTS, and react with hops, leans, and scale cues.

---

## Option B: Add aligned expressions (lip-sync, blinking & emotion tags)

To add animated lip-sync, natural blinking, laughing, and starry eyes, place `neutral` plus any subset of expression images in one folder and re-run the exact same script.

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

### Build and visually verify

```bash
python3 scripts/build-character.py \
  --src path/to/miko-art/ \
  --name "Miko" \
  --preview /tmp/miko-preview.png
```

`build-character.py` auto-aligns minor 1–6 px generation drift against `neutral`, auto-detects mouth and eye diff regions (no manual pixel coordinates), and outputs a contact sheet at `/tmp/miko-preview.png` so you can check every expression and the Settings avatar at a glance.

---

## Option C: Add motion gesture clips (optional)

If you want your character to wave, nod, point, or cheer while talking (like Lumi), you can generate short green-screen gesture videos and process them into transparent VP9 `.webm` clips.

### 1. Export your green-screen reference still

First, export your character's `neutral.webp` onto a flat solid `#00FF00` chroma-key green background at the exact 3:4 canvas framing:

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
Read AGENTS.md and docs/CUSTOM_CHARACTER.md.

I want to add my own character to Aniwaffle Desktop Character using this image: [attach or paste image path].
Her name is [Name] and her vibe is [2-3 personality traits].

1. Build her character pack into assets/characters/<id>/ using scripts/build-character.py
   (if you have an image-editing tool, generate the 5 aligned expression edits on #00FF00 green first;
   otherwise build from my image now and give me the exact expression prompts so we can add lip-sync & blinks next).
2. Inspect the generated preview sheet to verify clean cutout edges, aligned overlays, and an uncut head avatar.
3. Run npm test and launch the app so I can select her in Settings → Character.
```
