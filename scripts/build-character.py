#!/usr/bin/env python3
"""Build a self-contained character pack under assets/characters/<id>/ from source images.

Works with EITHER:
  - A single character image (--src path/to/character.png) -> breathing + talking + body motion immediately, OR
  - A folder containing `neutral.{png,jpg,webp}` plus any subset of expression edits:
      Mouths (for lip-sync):   mouth-open, smile-open
      Faces  (for blinks/tags): blink (or proud), laugh, sparkle, surprised, startled

Features:
  - Auto-keys flat chroma-green or solid backgrounds if the input has no alpha channel (preserving interior colors)
  - Auto-frames onto the standard 970x1280 portrait canvas with uncut head/hair
  - Auto-aligns every expression image to `neutral` to eliminate generation drift
  - Auto-detects mouth & eye/blush diff regions (zero manual pixel coordinates required)
  - Generates neutral.webp, cropped lossless expression WebPs, layers.json, clips/clips.json ({} if still-only),
    avatar.png (full head), tray.png, tray@2x.png, character.json, and an optional visual preview sheet.

Dependencies: Pillow, numpy (`pip install pillow numpy`)
"""
from __future__ import annotations

import argparse
from collections import deque
import json
from pathlib import Path
import re
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

CANVAS_W, CANVAS_H = 970, 1280
EXTS = (".png", ".webp", ".jpg", ".jpeg")


def find_image(src_dir: Path, names: tuple[str, ...]) -> Path | None:
    for name in names:
        for ext in EXTS:
            p = src_dir / f"{name}{ext}"
            if p.is_file():
                return p
    return None


def key_background(im: Image.Image) -> Image.Image:
    """If the image is opaque at the corners, remove a solid green-screen or flat outer background cleanly."""
    rgba = im.convert("RGBA")
    arr = np.asarray(rgba, dtype=np.float32).copy()
    h, w = arr.shape[:2]

    corners = np.concatenate([
        arr[:8, :8].reshape(-1, 4),
        arr[:8, -8:].reshape(-1, 4),
        arr[-8:, :8].reshape(-1, 4),
        arr[-8:, -8:].reshape(-1, 4),
    ], axis=0)
    if float(corners[:, 3].mean()) < 220:
        return rgba  # Already transparent

    bg = np.median(corners[:, :3], axis=0)
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    is_chroma_green = (bg[1] - max(bg[0], bg[2])) > 75 and bg[1] > 140

    if is_chroma_green:
        # Chroma-key green: strong green dominance separates #00FF00 background (and arm/hair gaps)
        # from soft pastel mint eyes/accessories where g - max(r, b) is much smaller.
        dom = g - np.maximum(r, b)
        # Soft ramp: dom >= 68 -> alpha 0, dom <= 28 -> alpha 1
        alpha = np.clip((68.0 - dom) / 40.0, 0.0, 1.0)
        # Also protect dark/muted pixels where green itself isn't bright
        alpha = np.where(g < 95.0, 1.0, alpha)

        # Clean up thin anti-aliased fringe and despill green ONLY within 2px of transparent pixels
        bg_mask = alpha < 0.98
        near_bg = np.asarray(
            Image.fromarray((bg_mask * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))
        ) > 0
        despill = near_bg & (dom > 6.0)
        arr[..., 1] = np.where(despill, np.maximum(r, b) + np.minimum(dom * 0.25, 4.0), g)
        arr[..., 3] = np.round(alpha * 255.0)
        # Remove isolated tiny transparent speck inside the silhouette (eyes/highlights)
        # Keep only transparent regions that are chroma green (already gated by dom)
        return Image.fromarray(arr.clip(0, 255).astype(np.uint8), "RGBA")

    # Generic solid flat background: flood-fill from image borders only so interior white shirts stay intact.
    dist = np.sqrt(((arr[..., :3] - bg) ** 2).sum(axis=2))
    bg_candidate = dist < 34.0
    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        for y in (0, h - 1):
            if bg_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if bg_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and bg_candidate[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    alpha = np.where(visited, 0.0, 255.0).astype(np.uint8)
    alpha_im = Image.fromarray(alpha).filter(ImageFilter.GaussianBlur(0.8))
    arr[..., 3] = np.minimum(arr[..., 3], np.asarray(alpha_im, dtype=np.float32))
    return Image.fromarray(arr.clip(0, 255).astype(np.uint8), "RGBA")


def fit_to_canvas(rgba: Image.Image) -> tuple[Image.Image, tuple[int, int, int, int, float, float, float, float]]:
    """Scale character cleanly onto CANVAS_W x CANVAS_H (bottom-aligned, centered horizontally, margin on top)."""
    arr = np.asarray(rgba)
    ys, xs = np.nonzero(arr[..., 3] > 20)
    if len(xs) == 0:
        raise ValueError("Image appears completely transparent after background keying.")
    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
    # Preserve original framing if already close to 3:4 portrait with full character
    sw, sh = rgba.size
    if abs((sw / sh) - (CANVAS_W / CANVAS_H)) < 0.06 and y0 > sh * 0.02 and y1 > sh * 0.90:
        scale = min(CANVAS_W / sw, CANVAS_H / sh)
        nw, nh = int(round(sw * scale)), int(round(sh * scale))
        ox, oy = (CANVAS_W - nw) // 2, CANVAS_H - nh
        out = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
        out.paste(rgba.resize((nw, nh), Image.LANCZOS), (ox, oy))
        return out, (ox, oy, nw, nh, 0.0, 0.0, 1.0, 1.0)

    # Otherwise crop tightly to character and place nicely with ~5% top margin, bottom-aligned
    cropped = rgba.crop((x0, y0, x1, y1))
    cw, ch = cropped.size
    scale = min((CANVAS_W * 0.92) / cw, (CANVAS_H * 0.94) / ch)
    nw, nh = int(round(cw * scale)), int(round(ch * scale))
    ox, oy = (CANVAS_W - nw) // 2, CANVAS_H - nh
    out = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    out.paste(cropped.resize((nw, nh), Image.LANCZOS), (ox, oy))
    return out, (ox, oy, nw, nh, x0 / sw, y0 / sh, x1 / sw, y1 / sh)


def align_to_neutral(
    expr_im: Image.Image,
    neutral_rgba: np.ndarray,
    placement: tuple[int, int, int, int, float, float, float, float],
) -> np.ndarray:
    """Resize expression onto the exact same placement as neutral and snap any 1-6px drift using torso/hair matching."""
    ox, oy, nw, nh, fx0, fy0, fx1, fy1 = placement
    rgba = expr_im.convert("RGBA")
    ew, eh = rgba.size
    if (fx0, fy0, fx1, fy1) != (0.0, 0.0, 1.0, 1.0):
        rgba = rgba.crop((int(round(fx0 * ew)), int(round(fy0 * eh)), int(round(fx1 * ew)), int(round(fy1 * eh))))
    # Match neutral's canvas size directly
    base_canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    base_canvas.paste(rgba.resize((nw, nh), Image.LANCZOS), (ox, oy))
    cand = np.asarray(base_canvas, dtype=np.float32)

    # Compare grayscale inside stable lower-body/shoulder band (y: 45%..85% of canvas) where face doesn't change
    y_a, y_b = int(CANVAS_H * 0.45), int(CANVAS_H * 0.85)
    x_a, x_b = int(CANVAS_W * 0.15), int(CANVAS_W * 0.85)
    ref_band = neutral_rgba[y_a:y_b, x_a:x_b, :3].mean(axis=2)
    ref_mask = neutral_rgba[y_a:y_b, x_a:x_b, 3] > 200
    if ref_mask.sum() < 500:
        return cand

    best_score = float("inf")
    best_shift = (0, 0)
    cand_gray = cand[..., :3].mean(axis=2)
    for dy in range(-6, 7):
        for dx in range(-6, 7):
            sub = cand_gray[y_a + dy:y_b + dy, x_a + dx:x_b + dx]
            if sub.shape != ref_band.shape:
                continue
            score = float(np.abs(sub[ref_mask] - ref_band[ref_mask]).mean())
            if score < best_score:
                best_score = score
                best_shift = (dx, dy)

    dx, dy = best_shift
    if dx != 0 or dy != 0:
        shifted = np.zeros_like(cand)
        src_y0, src_y1 = max(0, dy), min(CANVAS_H, CANVAS_H + dy)
        dst_y0, dst_y1 = max(0, -dy), min(CANVAS_H, CANVAS_H - dy)
        src_x0, src_x1 = max(0, dx), min(CANVAS_W, CANVAS_W + dx)
        dst_x0, dst_x1 = max(0, -dx), min(CANVAS_W, CANVAS_W - dx)
        shifted[dst_y0:dst_y1, dst_x0:dst_x1] = cand[src_y0:src_y1, src_x0:src_x1]
        cand = shifted
    return cand


def ellipse_mask(box: tuple[int, int, int, int], feather: float) -> np.ndarray:
    x0, y0, x1, y1 = box
    yy, xx = np.mgrid[0:CANVAS_H, 0:CANVAS_W]
    rx = max(1.0, (x1 - x0) / 2.0)
    ry = max(1.0, (y1 - y0) / 2.0)
    cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
    m = (((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2) <= 1.0
    return np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(feather)), dtype=np.float32) / 255.0


def largest_component_box(mask: np.ndarray) -> tuple[int, int, int, int] | None:
    """Return bounding box (x0, y0, x1, y1) of the largest 4-connected foreground cluster in `mask`."""
    # Downsample 2x for fast pure-Python BFS
    small = mask[::2, ::2]
    h, w = small.shape
    visited = np.zeros((h, w), dtype=bool)
    best_count = 0
    best_box = None
    ys, xs = np.nonzero(small)
    for sy, sx in zip(ys.tolist(), xs.tolist()):
        if visited[sy, sx]:
            continue
        q: deque[tuple[int, int]] = deque([(sy, sx)])
        visited[sy, sx] = True
        min_x = max_x = sx
        min_y = max_y = sy
        count = 0
        while q:
            cy, cx = q.popleft()
            count += 1
            if cx < min_x: min_x = cx
            if cx > max_x: max_x = cx
            if cy < min_y: min_y = cy
            if cy > max_y: max_y = cy
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and small[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))
        if count > best_count:
            best_count = count
            best_box = (min_x * 2, min_y * 2, (max_x + 1) * 2, (max_y + 1) * 2)
    return best_box


def save_layer(out_dir: Path, name: str, img_rgba: np.ndarray, mask: np.ndarray, neutral_alpha: np.ndarray, pad: int = 8) -> list[int]:
    out = img_rgba.copy()
    out[..., 3] = neutral_alpha * mask
    ys, xs = np.nonzero(mask > 0.006)
    if len(xs) == 0:
        raise ValueError(f"Expression `{name}` had no visible difference from neutral in the face region.")
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(CANVAS_W, int(xs.max()) + pad + 1)
    y1 = min(CANVAS_H, int(ys.max()) + pad + 1)
    box = [x0, y0, x1, y1]
    Image.fromarray(out.clip(0, 255).astype(np.uint8), "RGBA").crop(box).save(out_dir / f"{name}.webp", lossless=True)
    return box


def detect_head_bounds(neutral_rgba: np.ndarray) -> tuple[int, int, int, int]:
    """Locate the character's head region (including hair/buns/ears) from alpha silhouette."""
    alpha = neutral_rgba[..., 3] > 20
    ys, xs = np.nonzero(alpha)
    top_y = int(ys.min())
    bot_y = int(ys.max())
    char_h = max(1, bot_y - top_y)
    head_h = int(char_h * 0.44)
    head_y1 = min(CANVAS_H, top_y + head_h)
    head_xs = np.nonzero(alpha[top_y:head_y1])[1]
    hx0, hx1 = int(head_xs.min()), int(head_xs.max()) + 1
    return hx0, top_y, hx1, head_y1


def make_head_tray(
    neutral_im: Image.Image,
    neutral_rgba: np.ndarray,
    hx0: int,
    hy0: int,
    hx1: int,
    hy1: int,
    mouth_box: tuple[int, int, int, int] | None = None,
) -> Image.Image:
    """Extract a clean head+hair-only square cutout (no neck or shoulders) for the system tray icon."""
    alpha = neutral_rgba[..., 3] > 20
    ys = np.nonzero(alpha)[0]
    top_y, bot_y = int(ys.min()), int(ys.max())
    char_h = max(1, bot_y - top_y)

    # Find the narrow neck below the widest part of the head/hair.
    scan_end = min(CANVAS_H, top_y + int(char_h * 0.52))
    widths = [int(alpha[y].sum()) for y in range(top_y, scan_end)]
    peak_i = int(np.argmax(widths[:max(1, int(len(widths) * 0.72))])) if widths else 0
    min_after = peak_i + int(np.argmin(widths[peak_i:])) if widths else int(char_h * 0.35)
    peak_w = widths[peak_i] if widths else 1
    min_w = widths[min_after] if widths else peak_w

    # Use detected neck if there's a real pinch (< 60% of head width); otherwise fall back below mouth/chin.
    if min_w < peak_w * 0.60:
        cut_y = top_y + min_after
    elif mouth_box is not None:
        cut_y = min(CANVAS_H, mouth_box[3] + 28)
    else:
        cut_y = min(CANVAS_H, top_y + int(char_h * 0.35))

    # Measure head horizontal span strictly above the neck cut (excluding shoulders).
    head_mask = alpha[top_y:cut_y]
    h_xs = np.nonzero(head_mask)[1]
    x0 = int(h_xs.min()) if len(h_xs) else hx0
    x1 = int(h_xs.max()) + 1 if len(h_xs) else hx1

    # Copy head region and mask out everything below cut_y (with a short soft fade at the chin/neck boundary).
    arr = np.asarray(neutral_im, dtype=np.float32).copy()
    arr[cut_y:, :, 3] = 0.0
    fade_px = min(14, max(4, (cut_y - top_y) // 25))
    arr[cut_y - fade_px:cut_y, :, 3] *= np.linspace(1.0, 0.0, fade_px, dtype=np.float32)[:, None]
    head_im = Image.fromarray(arr.clip(0, 255).astype(np.uint8), "RGBA").crop((x0, top_y, x1, cut_y))

    # Center head+hair cleanly inside a square with 4% margin so top hair/buns never clip.
    hw, hh = head_im.size
    side = int(round(max(hw, hh) * 1.06))
    square = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    square.alpha_composite(head_im, ((side - hw) // 2, (side - hh) // 2))
    return square


def make_preview(out_dir: Path, boxes: dict, preview_path: Path) -> None:
    """Composite neutral + every generated layer side by side on a light checkerboard for instant visual QA."""
    neutral = Image.open(out_dir / "neutral.webp").convert("RGBA")
    names = ["neutral"] + [k for k in boxes.keys() if k != "size"]
    tile_w, tile_h = 260, 340
    sheet = Image.new("RGBA", (tile_w * (len(names) + 1), tile_h + 44), (244, 248, 255, 255))
    draw = ImageDraw.Draw(sheet)

    # Checkerboard helper behind character so any green halo or clipping stands out immediately
    def draw_checker(x0: int, y0: int, w: int, h: int, sq: int = 16) -> None:
        for yy in range(0, h, sq):
            for xx in range(0, w, sq):
                col = (232, 238, 248, 255) if ((xx // sq + yy // sq) % 2 == 0) else (248, 250, 255, 255)
                draw.rectangle((x0 + xx, y0 + yy, min(x0 + w, x0 + xx + sq), min(y0 + h, y0 + yy + sq)), fill=col)

    for i, name in enumerate(names):
        comp = neutral.copy()
        if name != "neutral":
            layer = Image.open(out_dir / f"{name}.webp").convert("RGBA")
            x0, y0, x1, y1 = boxes[name]
            comp.alpha_composite(layer, (x0, y0))
        # Crop upper half (full head + shoulders) cleanly into tile
        crop = comp.crop((40, 0, CANVAS_W - 40, int(CANVAS_H * 0.66))).resize((tile_w - 16, tile_h - 16), Image.LANCZOS)
        tx = i * tile_w + 8
        draw_checker(tx, 8, tile_w - 16, tile_h - 16)
        sheet.alpha_composite(crop, (tx, 8))
        draw.text((tx + 12, tile_h + 10), name, fill=(28, 46, 74, 255))

    # Last tile: Settings avatar + tray preview
    ax = len(names) * tile_w + 8
    draw_checker(ax, 8, tile_w - 16, tile_h - 16)
    av = Image.open(out_dir / "avatar.png").convert("RGBA").resize((180, 180), Image.LANCZOS)
    sheet.alpha_composite(av, (ax + (tile_w - 16 - 180) // 2, 48))
    tr = Image.open(out_dir / "tray@2x.png").convert("RGBA").resize((56, 56), Image.LANCZOS)
    sheet.alpha_composite(tr, (ax + (tile_w - 16 - 56) // 2, 250))
    draw.text((ax + 12, tile_h + 10), "avatar + tray", fill=(28, 46, 74, 255))

    preview_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(preview_path)


def slugify(value: str) -> str:
    s = re.sub(r"[^a-z0-9-]+", "-", value.lower()).strip("-")
    if not s:
        raise ValueError(f"Could not derive a valid character id from: {value!r}")
    return s


def main() -> None:
    ap = argparse.ArgumentParser(description="Build a character pack for Aniwaffle Desktop Character.")
    ap.add_argument("--src", required=True, help="Folder of source images (neutral + optional expressions), or a single image file.")
    ap.add_argument("--out", help="Output character pack folder (defaults to assets/characters/<id>)")
    ap.add_argument("--id", help="Character folder id (defaults to slug of --name or --out folder name)")
    ap.add_argument("--name", required=True, help="Display name shown in Settings and persona, e.g. Yukino")
    ap.add_argument("--voice-id", default="builtin_voice_051", help="Default Aniwaffle TTS voice ID")
    ap.add_argument("--persona", default="", help="Default persona system prompt for this character")
    ap.add_argument("--preview", help="Optional path to save a visual QA contact sheet PNG")
    args = ap.parse_args()

    src = Path(args.src)
    char_id = slugify(args.id or (Path(args.out).name if args.out else args.name))
    out_dir = Path(args.out) if args.out else Path("assets/characters") / char_id
    out_dir.mkdir(parents=True, exist_ok=True)

    if src.is_file():
        neutral_path = src
        src_dir = None
    elif src.is_dir():
        neutral_path = find_image(src, ("neutral", "base"))
        if neutral_path is None:
            raise FileNotFoundError(f"No neutral.(png|jpg|webp) found in {src}")
        src_dir = src
    else:
        raise FileNotFoundError(f"--src not found: {src}")

    neutral_keyed = key_background(Image.open(neutral_path))
    neutral_im, placement = fit_to_canvas(neutral_keyed)
    neutral_rgba = np.asarray(neutral_im, dtype=np.float32)
    neutral_alpha = neutral_rgba[..., 3]
    neutral_im.save(out_dir / "neutral.webp", lossless=True)

    hx0, hy0, hx1, hy1 = detect_head_bounds(neutral_rgba)
    head_h = hy1 - hy0
    head_w = hx1 - hx0
    face_x0 = hx0 + int(head_w * 0.16)
    face_x1 = hx1 - int(head_w * 0.16)
    face_y0 = hy0 + int(head_h * 0.30)
    face_y1 = hy0 + int(head_h * 0.96)
    solid_face = np.zeros((CANVAS_H, CANVAS_W), dtype=bool)
    solid_face[face_y0:face_y1, face_x0:face_x1] = neutral_alpha[face_y0:face_y1, face_x0:face_x1] > 200

    boxes: dict[str, list[int]] = {"size": [CANVAS_W, CANVAS_H]}
    mouth_box_union: tuple[int, int, int, int] | None = None

    if src_dir is not None:
        # 1. Load mouth layers and auto-detect the shared mouth bounding box
        mouth_imgs: dict[str, np.ndarray] = {}
        mouth_diffs: dict[str, np.ndarray] = {}
        face_cx = (face_x0 + face_x1) // 2
        mouth_band_x0 = face_cx - int(head_w * 0.18)
        mouth_band_x1 = face_cx + int(head_w * 0.18)
        mouth_band_y0 = hy0 + int(head_h * 0.64)
        mouth_band_y1 = hy0 + int(head_h * 0.95)
        for mname in ("mouth-open", "smile-open"):
            p = find_image(src_dir, (mname,))
            if p is None:
                continue
            aligned = align_to_neutral(Image.open(p), neutral_rgba, placement)
            mouth_imgs[mname] = aligned
            d = np.abs(aligned[..., :3] - neutral_rgba[..., :3]).sum(axis=2) > 40.0
            # Restrict to the lower-center mouth zone so smiling eye squints in smile-open cannot hijack mouth detection.
            d[:mouth_band_y0, :] = False
            d[mouth_band_y1:, :] = False
            d[:, :mouth_band_x0] = False
            d[:, mouth_band_x1:] = False
            d &= solid_face
            mouth_diffs[mname] = d

        if mouth_imgs:
            # Prefer mouth-open to anchor the mouth cluster (it changes only the mouth), then union smile-open nearby.
            anchor = largest_component_box(mouth_diffs["mouth-open"]) if "mouth-open" in mouth_diffs else None
            if anchor is not None and "smile-open" in mouth_diffs:
                ax0, ay0, ax1, ay1 = anchor
                aw_m, ah_m = max(24, ax1 - ax0), max(16, ay1 - ay0)
                near = np.zeros((CANVAS_H, CANVAS_W), dtype=bool)
                near[max(0, ay0 - ah_m):min(CANVAS_H, ay1 + ah_m), max(0, ax0 - aw_m):min(CANVAS_W, ax1 + aw_m)] = True
                comp = largest_component_box(mouth_diffs["mouth-open"] | (mouth_diffs["smile-open"] & near))
            else:
                mouth_union = np.zeros((CANVAS_H, CANVAS_W), dtype=bool)
                for md in mouth_diffs.values():
                    mouth_union |= md
                comp = largest_component_box(mouth_union)
            if comp is None:
                raise ValueError("Could not detect mouth differences in mouth-open / smile-open.")
            mx0, my0, mx1, my1 = comp
            # Generous padded mouth ellipse covering open & wide smiles cleanly
            pad_x = max(18, int((mx1 - mx0) * 0.45))
            pad_y = max(14, int((my1 - my0) * 0.45))
            mouth_box_union = (max(0, mx0 - pad_x), max(0, my0 - pad_y), min(CANVAS_W, mx1 + pad_x), min(CANVAS_H, my1 + pad_y))
            mmask = ellipse_mask(mouth_box_union, feather=5.0)
            for mname, aligned in mouth_imgs.items():
                boxes[mname] = save_layer(out_dir, mname, aligned, mmask, neutral_alpha)

        # 2. Load eye/face layers (blink maps to `proud` which drives blinking + <embarrassed>)
        face_specs = [
            ("proud", ("proud", "blink", "shy")),
            ("laugh", ("laugh",)),
            ("sparkle", ("sparkle",)),
            ("surprised", ("surprised",)),
            ("startled", ("startled",)),
        ]
        # Exclude the drawn mouth area (laugh/sparkle open wide and high above neutral's closed mouth)
        # using a rounded-rectangle mask strictly over the mouth column so wide horizontal upper lips
        # never leak in while leaving the left/right eye sockets untouched.
        if mouth_box_union is not None:
            mx_e0 = max(0, mouth_box_union[0] - 4)
            my_e0 = max(0, mouth_box_union[1] - 16)
            mx_e1 = min(CANVAS_W, mouth_box_union[2] + 4)
            my_e1 = min(CANVAS_H, mouth_box_union[3] + 12)
            mrect = Image.new("L", (CANVAS_W, CANVAS_H), 0)
            ImageDraw.Draw(mrect).rounded_rectangle((mx_e0, my_e0, mx_e1, my_e1), radius=28, fill=255)
            mouth_excl = np.asarray(mrect.filter(ImageFilter.GaussianBlur(3.5)), dtype=np.float32) / 255.0
        else:
            mouth_excl = np.zeros((CANVAS_H, CANVAS_W), dtype=np.float32)

        # Load and align all present face expressions first so we can compute solid open-eye sockets
        # (prevents faint lower-iris arcs or moving-clip eye shifts from peeking through closed-eye layers).
        face_imgs: dict[str, np.ndarray] = {}
        for out_name, aliases in face_specs:
            p = find_image(src_dir, aliases)
            if p is not None:
                face_imgs[out_name] = align_to_neutral(Image.open(p), neutral_rgba, placement)

        eye_top = hy0 + int(head_h * 0.34)
        eye_bot = (mouth_box_union[1] + 24) if mouth_box_union is not None else (hy0 + int(head_h * 0.80))
        search_x0 = hx0 + int(head_w * 0.22)
        search_x1 = hx1 - int(head_w * 0.22)
        search_face = np.zeros((CANVAS_H, CANVAS_W), dtype=bool)
        search_face[eye_top:eye_bot, search_x0:search_x1] = neutral_alpha[eye_top:eye_bot, search_x0:search_x1] > 200

        # Estimate cheek/skin median RGB from the lower-center nose/upper-cheek band (between eyes and mouth).
        skin_y0 = hy0 + int(head_h * 0.56)
        skin_y1 = (mouth_box_union[1] - 4) if mouth_box_union is not None else (hy0 + int(head_h * 0.68))
        skin_x0 = face_cx - int(head_w * 0.14)
        skin_x1 = face_cx + int(head_w * 0.14)
        skin_patch = neutral_rgba[skin_y0:max(skin_y0 + 8, skin_y1), skin_x0:skin_x1]
        skin_valid = skin_patch[skin_patch[..., 3] > 200][..., :3]
        skin_rgb = np.median(skin_valid, axis=0) if len(skin_valid) >= 20 else np.array([250.0, 232.0, 222.0], dtype=np.float32)

        # Build solid left & right open-eye socket masks from strong eye diffs (prefer closed-eye layers when present).
        eye_union = np.zeros((CANVAS_H, CANVAS_W), dtype=bool)
        socket_sources = [k for k in ("proud", "laugh") if k in face_imgs] or list(face_imgs.keys())
        for sname in socket_sources:
            ed = np.abs(face_imgs[sname][..., :3] - neutral_rgba[..., :3]).sum(axis=2) > 36.0
            ed &= search_face
            ed[mouth_excl > 0.2] = False
            eye_union |= ed

        eye_sockets = np.zeros((CANVAS_H, CANVAS_W), dtype=np.float32)
        eye_mid_y = (eye_top + eye_bot) // 2
        socket_boxes: list[tuple[int, int, int, int]] = []
        for side_x0, side_x1 in ((search_x0, face_cx), (face_cx, search_x1)):
            side_mask = np.zeros_like(eye_union)
            side_mask[:, side_x0:side_x1] = eye_union[:, side_x0:side_x1]
            comp = largest_component_box(side_mask)
            if comp is not None:
                sx0, sy0, sx1, sy1 = comp
                socket_boxes.append((sx0, sy0, sx1, sy1))
                # Pad each eye socket generously downward so lower-iris arcs & tilted clip eyes stay completely covered.
                ex0 = max(search_x0, sx0 - 10)
                ey0 = max(eye_top, sy0 - 6)
                ex1 = min(search_x1, sx1 + 10)
                ey1 = min(eye_bot, sy1 + 18)
                eye_sockets = np.maximum(eye_sockets, ellipse_mask((ex0, ey0, ex1, ey1), feather=6.0))

        # Anchor cheek horizontal bounds and upper brow cutoff to the detected eyes (independent of hair width/ahoge).
        if socket_boxes:
            cheek_x0 = max(search_x0, min(b[0] for b in socket_boxes) - 18)
            cheek_x1 = min(search_x1, max(b[2] for b in socket_boxes) + 18)
            eye_top = max(eye_top, min(b[1] for b in socket_boxes) - 24)
            eye_mid_y = int(round(sum((b[1] + b[3]) / 2.0 for b in socket_boxes) / len(socket_boxes)))
        else:
            cheek_x0, cheek_x1 = search_x0, search_x1

        cheek_face = np.zeros((CANVAS_H, CANVAS_W), dtype=bool)
        cheek_face[eye_top:eye_bot, cheek_x0:cheek_x1] = neutral_alpha[eye_top:eye_bot, cheek_x0:cheek_x1] > 200
        cheek_env = np.asarray(
            Image.fromarray((cheek_face * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(5)),
            dtype=np.float32,
        ) / 255.0

        for out_name, aligned in face_imgs.items():
            rgb_diff = np.abs(aligned[..., :3] - neutral_rgba[..., :3]).sum(axis=2)
            # Lower threshold (18) captures soft blush and faint lower-iris rims cleanly.
            d = rgb_diff > 18.0
            d &= cheek_face
            d[mouth_excl > 0.15] = False
            grown = Image.fromarray((d * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(15))
            diff_mask = np.asarray(grown.filter(ImageFilter.GaussianBlur(6)), dtype=np.float32) / 255.0

            mask = np.maximum(diff_mask, eye_sockets) * cheek_env * (1.0 - mouth_excl)

            # Exclude unchanged hair/bang pixels above eye center so swaying bangs on motion clips never double-ghost.
            non_skin_expr = np.abs(aligned[..., :3] - skin_rgb).sum(axis=2) > 55.0
            non_skin_base = np.abs(neutral_rgba[..., :3] - skin_rgb).sum(axis=2) > 55.0
            unchanged_hair = non_skin_expr & non_skin_base & (rgb_diff < 26.0)
            unchanged_hair[eye_mid_y:, :] = False
            if unchanged_hair.any():
                hair_dil = Image.fromarray((unchanged_hair * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3))
                hair_soft = np.asarray(hair_dil.filter(ImageFilter.GaussianBlur(2.0)), dtype=np.float32) / 255.0
                mask = mask * (1.0 - hair_soft)

            boxes[out_name] = save_layer(out_dir, out_name, aligned, np.clip(mask, 0.0, 1.0), neutral_alpha)

    (out_dir / "layers.json").write_text(json.dumps(boxes, indent=2) + "\n", encoding="utf-8")

    # Still-only clips/clips.json (preserve existing clips.json if user already added motion clips)
    clips_dir = out_dir / "clips"
    clips_dir.mkdir(exist_ok=True)
    clips_json = clips_dir / "clips.json"
    if not clips_json.exists():
        clips_json.write_text("{}\n", encoding="utf-8")

    # Settings avatar (176x176): full head + buns/hair tips completely uncut
    cx = (hx0 + hx1) // 2
    side = int(max(head_w * 1.12, head_h * 1.08))
    ax0 = max(0, min(CANVAS_W - side, cx - side // 2))
    ay0 = max(0, hy0 - int(side * 0.06))
    avatar_crop = neutral_im.crop((ax0, ay0, ax0 + side, ay0 + side))
    avatar_crop.resize((176, 176), Image.LANCZOS).save(out_dir / "avatar.png")

    # Menu bar tray icon (20x20 & 40x40): full uncut head + hair + face only (no neck or shoulders).
    tray_src = make_head_tray(neutral_im, neutral_rgba, hx0, hy0, hx1, hy1, mouth_box_union)
    for size, fname in ((20, "tray.png"), (40, "tray@2x.png")):
        tray_src.resize((size, size), Image.LANCZOS).save(out_dir / fname)

    default_persona = args.persona.strip() or (
        f"You are {args.name}, a friendly AI character living on the user's desktop.\n"
        "You are warm, expressive, and fun to talk to.\n"
        "Reply in natural spoken Japanese (or match the user's language if they ask), short (1 to 3 sentences)."
    )
    meta = {
        "id": char_id,
        "name": args.name,
        "defaultVoiceId": args.voice_id,
        "defaultPersona": default_persona,
    }
    (out_dir / "character.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if args.preview:
        make_preview(out_dir, boxes, Path(args.preview))

    print(f"Built character `{char_id}` ({args.name}) -> {out_dir}")
    print("Layers:", list(boxes.keys()))


if __name__ == "__main__":
    main()
