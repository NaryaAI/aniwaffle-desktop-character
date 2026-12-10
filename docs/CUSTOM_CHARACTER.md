# Make It Your Own Character

You can swap Lumi out for your own character using **aligned expression PNGs** (required) and **optional green-screen motion clips**. Every voice and emotion tag in Waffle TTS works automatically once your assets are in place.

---

## 1. Still Expression Layers (Required)

The app composites your character from one base standing image plus pixel-aligned expression layers on the same canvas (for example `970×1280`, transparent PNG).

### Minimum set (4 images)
| File | What changes | Used for |
| --- | --- | --- |
| `neutral.png` | Base half-body standing pose, relaxed closed smile | Idle pose & closed mouth |
| `mouth-open.png` | Same image, mouth slightly open | Half-loudness lip-sync |
| `smile-open.png` | Same image, open happy mouth | Full-loudness lip-sync |
| `proud.png` | Same image, eyes gently closed in a smile | Natural blinking & `<embarrassed>` |

### Optional emotion faces (tag-driven)
| File | Triggered by Waffle TTS tags |
| --- | --- |
| `surprised.png` | `<surprised>` |
| `laugh.png` | `[laughing]` |
| `sparkle.png` | `<happy>` lines ending in `！` |
| `startled.png` | `[gasping]` or `<surprised><shouting>` |

### Prompting an image generator / editor
Start from a clean front-facing half-body standing still with **~15% breathing room** on all sides so hands and hair stay inside the frame.

When generating each expression diff (Nano Banana, GPT Image, or any image-to-image editor), pass `neutral.png` as the reference and lock everything except the target feature:

```text
Keep the exact same character, pose, framing, camera angle, hair, outfit,
lighting, and canvas alignment as the reference image. Do not shift or rescale
the body. Change ONLY the facial expression:
```

Append one target per image:
- **`mouth-open.png`**: `mouth slightly open in a relaxed speaking shape, eyes unchanged.`
- **`smile-open.png`**: `happy open-mouth smile while speaking, eyes unchanged.`
- **`proud.png`**: `both eyes gently closed in a warm smile, mouth unchanged.`
- **`surprised.png`**: `wide bright surprised eyes and slightly raised brows, mouth unchanged.`
- **`laugh.png`**: `eyes squeezed shut happily with soft cheek blush, mouth unchanged.`
- **`sparkle.png`**: `bright sparkling starry eyes with soft cheek blush, mouth unchanged.`
- **`startled.png`**: `comic shock blank white eyes with tiny pupils, mouth unchanged.`

Point `SRC` in `scripts/build-lumi.py` at the folder holding your aligned PNGs, adapt the mouth/eye crop boxes to your character's face coordinates, and run:

```bash
python3 scripts/build-lumi.py
```

This crops each expression to its minimal aligned layer (`assets/lumi/*.webp`) and writes `assets/lumi/layers.json`.

---

## 2. Motion Video Clips (Optional)

Motion clips give your character natural hand gestures while speaking. The app plays transparent VP9 WebM clips (`assets/lumi/clips/*.webm`) and overlays your real-time mouth layers onto the tracked face (`clips.json`).

### Best practice: First + Last Frame on flat green
Place `neutral.png` onto a flat solid chroma-key green background (`#00FF00`) with the exact same framing (`still.png`).

When generating gesture clips with a video model (Seedance, MiniMax, Kling, etc.), **use First + Last Frame mode with that same green-screen still as both the first and last frame**. Every gesture then starts and ends cleanly in the resting standing pose, looping smoothly without pose jumps or color drift.

### Shared prompt prefix (append to every gesture)
```text
Flat solid chroma-key bright green (#00FF00) background with no shadows,
gradients, or studio lighting falloff. Locked static camera with no zoom, pan,
or tilt. Keep the exact same character design, proportions, hair, and outfit
from the reference frame. Keep elbows tucked close to the body so hands and
fingers never leave the frame. Keep her mouth gently closed the whole time.
```

### Starter gesture prompts (4–5 seconds each)
- **`hello` (greeting)**: `Raise one hand beside her shoulder and wave warmly with an open palm while keeping the other arm relaxed at her side, then return cleanly to the resting pose.`
- **`nod` (explaining / agreeing)**: `Keep both arms relaxed at her sides. Lean slightly forward and give two gentle friendly nods, then return to the resting pose.`
- **`point` (highlighting a point)**: `Lift one hand beside her cheek with the index finger pointing upward while keeping the other arm relaxed down, then lower the hand back to rest.`
- **`cheer` (excited / happy)**: `Raise one hand in front of her chest into a small energetic fist pump with a cheerful nod while the other arm stays down, then return to rest.`
- **`bye` (closing)**: `Raise one hand beside her face and wave goodbye happily with a slight head tilt while the other arm stays down, then lower the hand back to rest.`

### Processing clips into the app
Point `SRC` and the `CLIPS` map (plus face/mouth coordinates) in `scripts/build-clips.py` at your green-screen MP4 clips and `still.png`, then run:

```bash
python3 scripts/build-clips.py
```

`build-clips.py` tracks the face frame by frame, ensures a clean closed mouth across every frame, keys the green screen, aligns colors to `neutral.png`, and writes transparent VP9 WebM clips plus `assets/lumi/clips/clips.json`. (To start still-only without motion clips, set `assets/lumi/clips/clips.json` to `{}`.)

---

## 3. Customize with a Coding Agent

This repository includes [`AGENTS.md`](../AGENTS.md) with the exact coordinate-adaptation, still-only fallback (`clips.json = {}`), and source-file checklist for coding agents.

Hand this repository directly to Claude Code, Codex, or Cursor:

```text
Read AGENTS.md, README.md, and docs/CUSTOM_CHARACTER.md.

Help me build my own desktop character powered by Waffle TTS:
1. Configure my Aniwaffle API key, Waffle TTS voice, and LLM key.
2. Replace the default character with my own artwork — if I only have one base image,
   give me the expression and optional green-screen gesture video prompts from
   docs/CUSTOM_CHARACTER.md first:
   - Still expression layers (required): base standing PNG plus aligned mouth, blink,
     and expression PNGs, processed with scripts/build-lumi.py adapted to my character.
   - Motion video clips (optional): green-screen gesture videos processed with
     scripts/build-clips.py into clips.json (or set clips.json to {} to start still-only).
3. Update the character name, persona prompt, and Waffle emotion/spatial tags, then run npm test.
```
