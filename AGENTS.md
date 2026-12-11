# Coding Agent Playbook (`aniwaffle-desktop-character`)

This repository is a complete local desktop voice-character app powered by **Aniwaffle TTS**. Character packs live under `assets/characters/<id>/` and are **auto-discovered** in **Settings → Character** with zero application code changes required.

- `assets/characters/lumi/`: full showcase pack (expressions + 11 VP9 motion clips).
- `assets/characters/yukino/`: lightweight still-only reference pack (neutral + 5 expression layers, zero video clips).

Use this playbook whenever a user asks you to put their own character image into the app, create expression layers, add optional gesture clips, or customize behavior.

---

## Workflow: Putting the User's Character into the App

### Step 1: Inspect the user's input image(s)

Look at what the user provided:

1. **A character reference sheet (multiple angles, turnaround, or small expression panels)**
   - Do **not** pass a multi-view turnaround sheet directly to `build-character.py` as `neutral`.
   - Either crop out a clean front standing pose (if high-res and clean), or use an image generation/editing model (or ask the user to generate one using the prompt in `docs/CUSTOM_CHARACTER.md`) to produce a clean **3:4 front-facing upper-body/thigh-up standing portrait (`neutral.png`) on a flat solid chroma-key bright green (`#00FF00`) background** with the character centered and ~10% headroom above hair/ears/buns.
2. **A single standing character image (PNG/JPG/WebP, transparent or plain background)**
   - You can build a working character pack **immediately** (Step 2A), AND offer/generate the 5 matching expression edits (Step 2B) so the character lip-syncs, blinks, laughs, and gets starry eyes.
3. **A folder of `neutral` + aligned expression images**
   - Proceed straight to Step 2B.

---

### Step 2A: Fast path (single image working in 30 seconds)

Requires Python 3 with `pillow` and `numpy` (`pip install pillow numpy`).

```bash
python3 scripts/build-character.py \
  --src path/to/character.png \
  --name "Miko" \
  --preview /tmp/miko-preview.png
```

What `scripts/build-character.py` automatically does (no manual pixel coordinates needed):
- Removes solid `#00FF00` green-screen or flat outer backgrounds while protecting interior colors (e.g. mint eyes, white shirts).
- Scales and frames onto the standard `970×1280` transparent canvas.
- Writes `assets/characters/miko/`:
  - `neutral.webp`
  - `layers.json`
  - `clips/clips.json` (`{}`, still-only mode)
  - `avatar.png` (full uncut head + hair for Settings)
  - `tray.png` & `tray@2x.png` (head-and-face-only icon for tray / menu bar, no neck or shoulders)
  - `character.json` (name, default Aniwaffle voice ID, default persona)

Visually inspect `/tmp/miko-preview.png` to verify clean background removal and uncut head framing.

---

### Step 2B: Full expression pack (recommended: lip-sync, blinks & emotion tags)

To give the character natural speaking mouths, blinking, laughing, and starry-eye reactions, put `neutral` plus any subset of pixel-locked expression edits in one folder:

| Filename (`.png`/`.jpg`/`.webp`) | What changes (everything else pixel-locked) | Drives |
| --- | --- | --- |
| `neutral` *(required)* | Front-facing standing pose, relaxed closed smile | Idle pose & closed mouth |
| `mouth-open` | Mouth slightly open in a relaxed speaking shape | Half-volume lip-sync |
| `smile-open` | Happy open-mouth smile while speaking | Full-volume lip-sync |
| `blink` *(or `proud`)* | Eyes gently closed in a warm smile, mouth closed | Natural blinking & `<embarrassed>` |
| `laugh` | Eyes squeezed shut happily (`><` / curved arcs) + soft cheek blush, mouth closed | `[laughing]` |
| `sparkle` | Bright glowing starry eyes + soft cheek blush, mouth closed | `<happy>` lines ending in `！` |
| `surprised` *(optional)* | Wide surprised eyes + slightly raised brows, mouth closed | `<surprised>` |
| `startled` *(optional)* | Comic-shock blank white eyes, mouth closed | `[gasping]` / `<surprised><shouting>` |

- **If you have an image-editing tool available**, generate the 5 expression edits (`mouth-open`, `smile-open`, `blink`, `laugh`, `sparkle`) directly using `neutral` as the reference image and the exact locked prompts in [`docs/CUSTOM_CHARACTER.md`](docs/CUSTOM_CHARACTER.md).
- **If you do not have an image-editing tool**, give the user the exact copy-paste prompts from [`docs/CUSTOM_CHARACTER.md`](docs/CUSTOM_CHARACTER.md) and ask them to save the outputs in one folder.

Then run **one command**:

```bash
python3 scripts/build-character.py \
  --src path/to/miko-art/ \
  --name "Miko" \
  --voice-id builtin_voice_051 \
  --persona "You are Miko, ..." \
  --preview /tmp/miko-preview.png
```

`scripts/build-character.py` automatically aligns any 1–6 px generation drift against `neutral`, auto-detects the mouth and eye/blush diff regions, crops minimal lossless `.webp` layers, and writes `layers.json`. Any omitted optional layer (such as `surprised` or `startled`) is safely skipped by the renderer.

**Always inspect `--preview` before finishing**:
- Check that no green/background halo remains on hair or clothing edges.
- Check that `mouth-open` and `smile-open` sit seamlessly on the face without clipping the chin or nose.
- Check that `proud` (blink), `laugh`, and `sparkle` keep the exact same head/hair alignment with no seam.
- Check that `avatar.png` and `tray@2x.png` show the entire head and hair (ears, buns, bows) without cropping them off.

---

### Step 3: Optional motion gesture clips (`scripts/build-clips.py`)

Only needed if the user wants animated arm/body gestures in addition to still expressions. Otherwise leave `clips/clips.json` as `{}` (the default, just like `yukino`).

1. **Export the exact green-screen First/Last-Frame reference image** from the user's character pack first:
   ```bash
   python3 scripts/build-clips.py --character miko --export-still /tmp/miko-still.png
   ```
2. **Guide the user on generating clips** using the full model list, settings, and quality checklist in [`docs/CUSTOM_CHARACTER.md`](docs/CUSTOM_CHARACTER.md):
   - Use any image-to-video model that supports **First + Last Frame** mode (such as **Seedance, Kling, Hailuo / MiniMax, Wan, Veo, or Runway**).
   - Upload that exact same `/tmp/miko-still.png` as **both the First Frame and the Last Frame**, set **3:4 portrait**, **4–5 seconds**, and **audio off**.
   - Emphasize the key constraints: flat solid `#00FF00` green background (no shadows or gradients), locked static camera (no zoom/pan), keep hands and elbows inside the frame, keep the mouth closed and keep hands away from covering the face/mouth, and keep lighting consistent.
   - Save files named after the gesture (`hello.mp4`, `nod.mp4`, `cheer.mp4`, `bye.mp4`, etc.).
3. **Process the videos into the character pack**:
   ```bash
   # Requires: pip install opencv-python-headless pillow numpy, plus ffmpeg with libvpx-vp9
   python3 scripts/build-clips.py \
     --character miko \
     --clips-dir path/to/miko-clips/
   ```
   `scripts/build-clips.py` reads `assets/characters/<id>/neutral.webp` and `layers.json` automatically with no hardcoded coordinates to edit. Check that `lost == 0` in the printed report and visually inspect several decoded frames from the resulting `.webm` clips to confirm clean green-screen removal, accurate face alignment, and a clean closed mouth with no grey smudge.

---

### Step 4: Configure persona & voice (optional)

Users can already change **Character**, **Aniwaffle TTS voice**, **LLM**, **Speech recognition**, and **Persona** directly in the app's Settings window with zero code changes.

To set good defaults for a new character pack, either pass `--voice-id` and `--persona` to `scripts/build-character.py` or edit `assets/characters/<id>/character.json`:

```json
{
  "id": "miko",
  "name": "Miko",
  "defaultVoiceId": "builtin_voice_065",
  "defaultPersona": "You are Miko, ..."
}
```

Do **not** hardcode character-specific logic into `src/` unless the user explicitly asks to customize app behavior (`src/renderer/character.ts` for new CSS moves/tag mappings, `src/shared/gestures.ts` for custom gesture trigger rules, `src/main/agent.ts` for LLM/tag rules).

---

### Step 5: Verify before handing back

```bash
npm run build
npm test
npm start
```

Note: In environments where `ELECTRON_RUN_AS_NODE=1` is exported in the shell, launch Electron with `env -u ELECTRON_RUN_AS_NODE npx electron .` (and make sure no installed copy of Aniwaffle Desktop Character is already running, since the app enforces a single instance).

Tell the user to open **Settings → Character** and pick their new character.
