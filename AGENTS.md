# Coding Agent Guide (`aniwaffle-desktop-character`)

This repository ships an Electron desktop character powered by Waffle TTS with a complete local voice-agent loop already wired up. Use this guide when helping a user set up, customize, or replace the default character (**Lumi**) with their own character.

---

## Important: Pre-built Assets vs. User Source Files

- `assets/lumi/` contains the pre-built runtime assets for the default character (`neutral.webp`, aligned face layers, `layers.json`, `tray*.png`, `avatar.png`, and `clips/*.webm` + `clips/clips.json`).
- **The raw source drawings and green-screen clips used to build Lumi are not committed to this repository.**
- Do **not** run `scripts/build-lumi.py` or `scripts/build-clips.py` as-is before pointing `SRC` at the user's own artwork folder and adapting the face/mouth coordinates to match the user's character.

---

## Playbook: Replacing Lumi with the User's Character

Follow these steps in order:

### 1. Check what artwork the user has right now
Ask the user what they already have:
- **Option A — Only a character idea or 1 standing image**: Share the exact image-editing prompts (and optional First + Last Frame green-screen video prompts) from [`docs/CUSTOM_CHARACTER.md`](docs/CUSTOM_CHARACTER.md) so they can generate aligned expression PNGs (and optionally gesture MP4s) first.
- **Option B — Aligned expression PNGs ready**: Proceed to Step 2.
- **Option C — Expression PNGs + green-screen gesture MP4s ready**: Proceed to Steps 2 and 3.

### 2. Build still expression layers (`scripts/build-lumi.py`) — Required
1. Point `SRC` in `scripts/build-lumi.py` at the folder holding the user's transparent, pixel-aligned PNGs (all on the same canvas size, e.g. `970×1280`):
   - **Minimum set (4 files)**: `neutral.png`, `mouth-open.png`, `smile-open.png`, `proud.png` (eyes closed in a smile, used for blinking and `<embarrassed>`).
   - **Optional tag faces**: `surprised.png`, `laugh.png`, `sparkle.png`, `startled.png`.
2. **Inspect the user's `neutral.png` before running anything.** Measure the canvas dimensions `(W, H)` and locate the user's actual:
   - Mouth ellipse (`mouth = ellipse(...)`)
   - Eye/brow/cheek diff region inside `eyes(name)` (`diff` y/x clamps and mouth exclusion ellipse)
   - Menu bar / Settings avatar crop (`face = ...crop(...)`)
   - macOS app icon head crop (`head = ...crop(...)`)
   Update those coordinates in `scripts/build-lumi.py` — do not leave Lumi's hardcoded coordinates unchanged if the new character's face sits elsewhere.
3. **If the user omits any optional faces** (`surprised`, `laugh`, `sparkle`, `startled`), remove those entries from `scripts/build-lumi.py`, remove them from `FACES` in `src/renderer/character.ts`, and remove their `<img>` tags in `src/renderer/character.html` (or point unused tag mappings in `spanFace` / `SOUNDS` to faces they did provide).
4. Run `python3 scripts/build-lumi.py` (requires `Pillow` and `numpy`).
5. Visually inspect the generated `assets/lumi/*.webp`, `assets/lumi/tray@2x.png`, `assets/lumi/avatar.png`, and `build/icon.png` to confirm clean crops with no stray hair, ear, or chin artifacts.

### 3. Handle motion video clips (`scripts/build-clips.py`) — Optional
- **If the user has NO motion clips yet (still-only mode)**:
  - Write `{}` to `assets/lumi/clips/clips.json` and delete the old Lumi `.webm` files from `assets/lumi/clips/`.
  - `src/renderer/character.ts` checks `if (!clips[name]) return stopClip()`, so the app runs cleanly on stills + loudness lip-sync + natural blinking + CSS emotion poses/moves (`hop`, `shy`, `whisper`, `shout`).
- **If the user DOES provide green-screen gesture MP4s**:
  1. Point `SRC` in `scripts/build-clips.py` at the folder containing the user's green-screen resting still (`art/still.png`, solid `#00FF00` background with the same framing as `neutral.png`) and gesture clips (`clips/<id>-lip.mp4`, or adjust the path template to match their filenames).
  2. Update `scripts/build-clips.py` for the new character:
     - `CLIPS` map (gesture name → clip filename stem) and `ORDER` (if any clip needs ping-pong return)
     - Canvas dimensions `AW, AH` and output `OUT_W, OUT_H` (matching the aspect ratio of `neutral.png`)
     - Face & head tracking boxes (`FACE`, `HEADBOX`), mouth box (`X0, Y0, X1, Y1`), closed-mouth patch oval (`CLOSED_OVAL`), and cheek skin sample patch (`ck`)
  3. Update `src/shared/gestures.ts` (`RULES`, `WAVES`, `PLAIN`) if the user's clip names differ from the default set.
  4. Run `python3 scripts/build-clips.py` (requires `opencv-python-headless`, `numpy`, and `ffmpeg` with `libvpx-vp9`).
  5. Verify `lost == 0` in the script output and visually inspect several decoded frames from the generated `assets/lumi/clips/*.webm` to confirm clean alpha edges and a clean closed mouth.

### 4. Update character name, persona, and Waffle TTS voice
- **Persona & Waffle TTS tag instructions**: `src/main/agent.ts` (`DEFAULT_PERSONA`, `waffleTagRules`)
- **Default Waffle voice ID & model**: `src/main/main.ts` (`defaults.aniwaffle.voiceId`, `defaults.aniwaffle.model`)
- **UI labels, window titles & tray strings**: `src/shared/i18n.ts`, `src/renderer/character.html`, `src/renderer/settings.html`, `src/main/main.ts`
- **Tag-to-expression & motion rules**: `src/renderer/character.ts` (`spanFace`, `POSES`, `ENTER`, `SOUNDS`, `MOVES`) and `src/shared/gestures.ts`

### 5. Verify before finishing
```bash
npm test      # TypeScript check + offline unit tests
npm start     # Compile and launch Electron locally to verify lip-sync, blinks, tags, and clips
```
