"""Build optional transparent VP9 motion clips for any character pack.

Reads a character pack from assets/characters/<id>/ (built by scripts/build-character.py)
and one or more green-screen gesture videos (<name>.mp4, such as hello.mp4, nod.mp4, cheer.mp4).

Per frame:
  1. Tracks the character's face from the still pose (affine optical flow).
  2. Erases any open mouth in the video and lays neutral.webp's closed mouth on top so
     live lip-sync overlays stay clean.
  3. Keys the green background, colour-matches the clip to neutral.webp, trims the still tail,
     and encodes VP9 with alpha to assets/characters/<id>/clips/<name>.webm.
  4. Writes per-frame face matrices and brightness gain into assets/characters/<id>/clips/clips.json.

Usage:
  # 1. Export a flat #00FF00 green-screen still to upload as First + Last Frame in your video model:
  python3 scripts/build-clips.py --character mychar --export-still /tmp/mychar-still.png

  # 2. Process the generated green-screen gesture videos into transparent VP9 clips + clips.json:
  python3 scripts/build-clips.py --character mychar --clips-dir path/to/videos
  python3 scripts/build-clips.py --character mychar --clips-dir path/to/videos hello nod

Dependencies: pillow (for --export-still); opencv-python-headless, pillow, numpy, and ffmpeg with libvpx-vp9 (for building clips).
"""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path
from typing import Any

GESTURE_NAMES = (
    "listen",
    "hello",
    "nod",
    "point",
    "ask",
    "onemore",
    "cheer",
    "size",
    "me",
    "bye",
    "startle",
)
OUT_W, OUT_H = 600, 792  # 2x the 300 px character stage width


def load_rgba(path: Path) -> Any:
    rgba = np.array(Image.open(path).convert("RGBA"))
    return cv2.cvtColor(rgba, cv2.COLOR_RGBA2BGRA)


def derive_boxes(layers: dict, aw: int, ah: int):
    mouth = layers.get("mouth-open") or layers.get("smile-open")
    if mouth and len(mouth) == 4:
        x0, y0, x1, y1 = [int(v) for v in mouth]
    else:
        x0, y0, x1, y1 = int(aw * 0.44), int(ah * 0.30), int(aw * 0.56), int(ah * 0.37)

    eyes = next((layers[k] for k in ("proud", "laugh", "sparkle", "surprised") if k in layers), None)
    if eyes and len(eyes) == 4:
        ex0, ey0, ex1, ey1 = [int(v) for v in eyes]
        face = (max(0, ex0 - 20), max(0, ey0 - 20), min(aw, ex1 + 20), min(ah, y1 + 10))
        head = (max(0, ex0 - 100), max(0, ey0 - 160), min(aw, ex1 + 100), min(ah, y1 + 35))
        ck_y0 = max(ey1 - 10, min(y0 - 24, (ey1 + y0) // 2 - 12))
        ck_y1 = max(ck_y0 + 14, min(y0 - 2, ck_y0 + 26))
        ck_x0 = max(0, x0 - 24)
        ck_x1 = min(aw, x0 + 18)
        cheek = (ck_x0, ck_y0, ck_x1, ck_y1)
    else:
        mw, mh = x1 - x0, y1 - y0
        face = (max(0, x0 - mw), max(0, y0 - int(mh * 1.8)), min(aw, x1 + mw), min(ah, y1 + 10))
        head = (max(0, x0 - int(mw * 1.8)), max(0, y0 - int(mh * 3.8)), min(aw, x1 + int(mw * 1.8)), min(ah, y1 + 35))
        cheek = (max(0, x0 - 20), max(0, y0 - 26), min(aw, x0 + 20), max(1, y0 - 2))

    return (x0, y0, x1, y1), face, head, cheek


def make_masks(aw: int, ah: int, mouth_box: tuple[int, int, int, int]):
    x0, y0, x1, y1 = mouth_box
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    rx, ry = max(8, (x1 - x0) // 2), max(6, (y1 - y0) // 2)

    mask = np.zeros((ah, aw), np.float32)
    cv2.ellipse(mask, (cx, cy), (rx, ry), 0, 0, 360, 1, -1)
    mask = cv2.GaussianBlur(mask, (0, 0), 5)

    closed_oval = np.zeros((ah, aw), np.float32)
    cv2.ellipse(closed_oval, (cx, cy), (max(8, int(rx * 0.58)), max(6, int(ry * 0.50))), 0, 0, 360, 1, -1)
    closed_oval = cv2.GaussianBlur(closed_oval, (0, 0), 4)

    def ellipse(cy_shift: int, fx: float, fy: float):
        m = np.zeros((ah, aw), np.uint8)
        cv2.ellipse(m, (cx, cy + cy_shift), (max(4, int((x1 - x0) * fx)), max(4, int((y1 - y0) * fy))), 0, 0, 360, 1, -1)
        return m

    return mask, closed_oval, ellipse(2, 0.62, 0.62), ellipse(0, 0.42, 0.34), ellipse(0, 0.25, 0.25)


def colour_map(first: Any, still_small: Any):
    """Match the clip's overall tone and local palette to neutral.webp so gestures don't shift colour."""
    both = (first[:, :, 3] >= 250) & (still_small[:, :, 3] >= 250)
    if both.sum() < 500:
        return lambda frame: None
    q = np.linspace(2, 98, 9)
    curves = [
        np.interp(np.arange(256), np.percentile(first[:, :, k][both], q), np.percentile(still_small[:, :, k][both], q))
        for k in range(3)
    ]
    curve = lambda img: np.dstack([curves[k][img[:, :, k]] for k in range(3)])
    grey = lambda img: cv2.cvtColor(np.clip(img, 0, 255).astype(np.uint8), cv2.COLOR_BGR2GRAY)
    flat = lambda img: cv2.magnitude(cv2.Sobel(grey(img), cv2.CV_32F, 1, 0), cv2.Sobel(grey(img), cv2.CV_32F, 0, 1)) < 40
    c0, still = curve(first), still_small[:, :, :3].astype(np.float64)
    pair = cv2.erode((both & flat(c0) & flat(still)).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    n = 256 // 8 + 1
    at = tuple(np.round(c0[pair] / 8).astype(int).T)
    shift, count = np.zeros((n, n, n, 3)), np.zeros((n, n, n))
    np.add.at(shift, at, still[pair] - c0[pair])
    np.add.at(count, at, 1)
    kernel = np.exp(-np.arange(-4, 5) ** 2 / (2 * 1.5 ** 2))
    for axis in range(3):
        shift, count = (np.apply_along_axis(lambda v: np.convolve(v, kernel, "same"), axis, t) for t in (shift, count))
    table = shift / (count + 30)[..., None]

    def apply(frame: Any):
        c = curve(frame)
        x = np.clip(c / 8, 0, n - 1 - 1e-6)
        i, f = np.floor(x).astype(int), x - np.floor(x)
        for corner in np.ndindex(2, 2, 2):
            w = np.prod([f[..., k] if corner[k] else 1 - f[..., k] for k in range(3)], axis=0)
            c += w[..., None] * table[i[..., 0] + corner[0], i[..., 1] + corner[1], i[..., 2] + corner[2]]
        frame[:, :, :3] = np.clip(np.round(c), 0, 255).astype(np.uint8)

    return apply


def erase_mouth(fr, A, W, H, around, BIG, MID, CORE):
    big = cv2.warpAffine(BIG, A, (W, H), flags=cv2.INTER_NEAREST)
    core = cv2.warpAffine(CORE, A, (W, H), flags=cv2.INTER_NEAREST)
    ys, xs = np.where(big > 0)
    if not len(ys):
        return fr
    y0, y1, x0, x1 = max(ys.min() - 12, 0), min(ys.max() + 13, H), max(xs.min() - 12, 0), min(xs.max() + 13, W)
    roi = fr[y0:y1, x0:x1]
    b, c = big[y0:y1, x0:x1] > 0, core[y0:y1, x0:x1] > 0
    non = (np.linalg.norm(roi - around, axis=2) > 36) & b
    red = (roi[:, :, 2] - roi[:, :, 1] > around[2] - around[1] + 16) & b

    def touching(m):
        n, lab = cv2.connectedComponents(m.astype(np.uint8))
        k = np.zeros(m.shape, bool)
        for q in range(1, n):
            if ((lab == q) & c).any():
                k |= lab == q
        return k

    inside = touching(red)
    if inside.any():
        keep = inside | (non & (cv2.dilate(inside.astype(np.uint8), np.ones((13, 13), np.uint8)) > 0))
    else:
        keep = touching(non) & (cv2.warpAffine(MID, A, (W, H), flags=cv2.INTER_NEAREST)[y0:y1, x0:x1] > 0)
    keep = keep.astype(np.uint8)
    if not keep.any() or keep.sum() > 0.55 * b.sum():
        return fr
    out = fr.copy()
    out[y0:y1, x0:x1] = cv2.inpaint(
        np.clip(roi, 0, 255).astype(np.uint8), cv2.dilate(keep, np.ones((9, 9), np.uint8)), 5, cv2.INPAINT_TELEA
    ).astype(np.float32)
    return out


to3 = lambda M: np.vstack([M, [0, 0, 1]])
box_pts = lambda b: np.array([[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]], np.float32)


def track(frames, W, H, still_bgr, aw, ah, mouth_box, face_box, head_box):
    still = cv2.resize(still_bgr, (W, H), interpolation=cv2.INTER_AREA)
    sx, sy = W / float(aw), H / float(ah)
    S0 = np.array([[sx, 0, 0], [0, sy, 0]], np.float32)
    ws = 720.0 / H
    small = [cv2.cvtColor(cv2.resize(f, None, fx=ws, fy=ws, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY) for f in [still] + frames]
    x0, y0, x1, y1 = mouth_box
    Ts, lost = [np.eye(3, dtype=np.float32)], 0
    for i in range(1, len(small)):
        prev, cur, M = small[i - 1], small[i], None
        for b in (face_box, head_box):
            mask = np.zeros_like(prev)
            cv2.fillConvexPoly(mask, (cv2.transform(cv2.transform(box_pts(b)[None], S0), Ts[-1][:2])[0] * ws).astype(np.int32), 255)
            mp = cv2.transform(cv2.transform(box_pts((x0 - 8, y0 - 8, x1 + 8, y1 + 8))[None], S0), Ts[-1][:2])[0] * ws
            cv2.fillConvexPoly(mask, mp.astype(np.int32), 0)
            p = cv2.goodFeaturesToTrack(prev, 240, 0.01, 3, mask=mask)
            if p is None or len(p) < 14:
                continue
            q, st, _ = cv2.calcOpticalFlowPyrLK(prev, cur, p, None, winSize=(31, 31) if i == 1 else (21, 21), maxLevel=4 if i == 1 else 3)
            a, bb = p[st.ravel() == 1].reshape(-1, 2), q[st.ravel() == 1].reshape(-1, 2)
            if len(a) < 12:
                continue
            M, inl = cv2.estimateAffinePartial2D(a, bb, method=cv2.RANSAC, ransacReprojThreshold=2.0)
            if M is not None and inl is not None and inl.sum() >= 10:
                break
            M = None
        if M is None:
            lost += 1
            Ts.append(Ts[-1].copy())
            continue
        Mf = M.astype(np.float32).copy()
        Mf[:, 2] /= ws
        Ts.append((to3(Mf) @ Ts[-1]).astype(np.float32))
    return [(T @ to3(S0))[:2] for T in Ts[1:]], S0, lost


def build_clip(
    name: str,
    video_path: Path,
    out_dir: Path,
    still_bgra: Any,
    still_bgr_on_green: Any,
    mouth_box: tuple[int, int, int, int],
    face_box: tuple[int, int, int, int],
    head_box: tuple[int, int, int, int],
    cheek_box: tuple[int, int, int, int],
):
    ah, aw = still_bgra.shape[:2]
    closed = still_bgra[:, :, :3].astype(np.float32)
    still_small = cv2.resize(still_bgra, (OUT_W, OUT_H), interpolation=cv2.INTER_AREA)
    MASK, CLOSED_OVAL, BIG, MID, CORE = make_masks(aw, ah, mouth_box)

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise SystemExit(f"Could not open video: {video_path}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
    W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    frames = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        frames.append(frame)
    cap.release()
    if not frames:
        raise SystemExit(f"No frames read from {video_path}")

    As, S0, lost = track(frames, W, H, still_bgr_on_green, aw, ah, mouth_box, face_box, head_box)
    to_clip = to3(S0) @ np.array([[aw / OUT_W, 0, 0], [0, ah / OUT_H, 0], [0, 0, 1]], np.float32)
    ck = cheek_box
    s_mean = closed[ck[1]:ck[3], ck[0]:ck[2]].reshape(-1, 3).mean(0)

    kept = 0
    out, mouth_mats, gain = [], [], []
    for fr, A in zip(frames, As):
        f = fr.astype(np.float32)
        wm = cv2.warpAffine(MASK, A, (W, H), flags=cv2.INTER_LINEAR)
        red = float((((f[:, :, 2] - f[:, :, 1]) > 55) * wm).sum() / max(wm.sum(), 1))
        c0, c1 = (A @ np.array([ck[0], ck[1], 1.0])).astype(int), (A @ np.array([ck[2], ck[3], 1.0])).astype(int)
        y0c, y1c = max(0, min(c0[1], c1[1])), min(H, max(c0[1], c1[1]) + 1)
        x0c, x1c = max(0, min(c0[0], c1[0])), min(W, max(c0[0], c1[0]) + 1)
        v = f[y0c:y1c, x0c:x1c].reshape(-1, 3)
        # Scalar luminance gain avoids tinting the closed-mouth patch green/purple when cheek patches touch blush or hair;
        # full-frame palette alignment is handled accurately by colour_map() below.
        g_scalar = float(np.clip(v.mean() / max(float(s_mean.mean()), 1.0), 0.92, 1.08)) if len(v) else 1.0
        if red >= 0.02:
            f = erase_mouth(f, A, W, H, v.mean(0) if len(v) else s_mean, BIG, MID, CORE)
        else:
            kept += 1
        co = cv2.warpAffine(CLOSED_OVAL, A, (W, H), flags=cv2.INTER_LINEAR)[:, :, None]
        f = f * (1 - co) + cv2.warpAffine(closed * g_scalar, A, (W, H), flags=cv2.INTER_LINEAR) * co
        b, gg, r = f[:, :, 0], f[:, :, 1], f[:, :, 2]
        alpha = 1 - np.clip((gg - np.maximum(r, b) - 28) / 46, 0, 1)
        # Despill only near keyed alpha edges so mint/green eyes and accessories inside stay intact.
        edge = (cv2.dilate((alpha < 0.98).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0)
        f[:, :, 1] = np.where(edge, np.minimum(gg, np.maximum(r, b) + 6), gg)
        bgra = np.dstack([np.clip(f, 0, 255), alpha * 255]).astype(np.uint8)
        out.append(cv2.warpAffine(bgra, to_clip[:2], (OUT_W, OUT_H), flags=cv2.INTER_AREA | cv2.WARP_INVERSE_MAP))
        mouth_mats.append((np.linalg.inv(to_clip) @ to3(A))[:2])
        gain.append(g_scalar)

    # Trim the still tail once the character settles back into rest pose.
    small = np.array([cv2.resize(o, (OUT_W // 4, OUT_H // 4), interpolation=cv2.INTER_AREA) for o in out], np.float32) / 255
    small = np.concatenate([small[..., :3] * small[..., 3:], small[..., 3:]], -1)
    rest = np.abs(small - small[-1]).mean((1, 2, 3)) * 1000
    peak = int(np.argmax(rest))
    settled = next((i for i in range(peak, len(rest)) if rest[i:].max() <= 4), len(out) - 1)
    end = min(len(out), settled + 3)

    recolour = colour_map(out[0], still_small)
    for o in out[:end]:
        recolour(o)

    dst = out_dir / f"{name}.webm"
    ff = subprocess.Popen(
        [
            "ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra",
            "-s", f"{OUT_W}x{OUT_H}", "-r", str(fps), "-i", "-",
            "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "32", "-row-mt", "1", "-an",
            str(dst),
        ],
        stdin=subprocess.PIPE,
    )
    assert ff.stdin is not None
    for o in out[:end]:
        ff.stdin.write(o.tobytes())
    ff.stdin.close()
    rc = ff.wait()
    if rc != 0:
        raise SystemExit(f"ffmpeg failed ({rc}) writing {dst}")

    entry = dict(
        fps=fps,
        frames=end,
        gain=[round(x / gain[0], 3) for x in gain[:end]],
        face=[[round(float(x), 4 if i % 3 < 2 else 2) for i, x in enumerate(M.ravel())] for M in mouth_mats[:end]],
    )
    report = dict(
        video=video_path.name,
        frames=end,
        fps=round(fps, 2),
        seconds=round(end / fps, 2),
        lost=lost,
        mouth_already_closed=kept,
    )
    return entry, report


def main() -> None:
    p = argparse.ArgumentParser(description="Build transparent VP9 motion clips for a character pack.")
    p.add_argument("--character", required=True, help="Character folder id under assets/characters/<id>")
    p.add_argument("--export-still", default="", help="Export a 3:4 #00FF00 green-screen still PNG from neutral.webp for First+Last-Frame video generation, then exit")
    p.add_argument("--clips-dir", default="", help="Directory with <gesture>.mp4 videos (e.g. hello.mp4, nod.mp4)")
    p.add_argument("--still", default="", help="Optional reference still image on green screen matching the clips' framing")
    p.add_argument("names", nargs="*", help="Optional subset of gesture names to build (default: all matching videos)")
    args = p.parse_args()

    char_dir = Path("assets/characters") / args.character
    neutral_path = char_dir / "neutral.webp"
    layers_path = char_dir / "layers.json"
    if not neutral_path.exists() or not layers_path.exists():
        raise SystemExit(f"Character pack not found at {char_dir}. Run scripts/build-character.py first.")

    if args.export_still:
        try:
            from PIL import Image as PilImage
        except ImportError as exc:
            raise SystemExit(f"Missing dependency ({exc}). Install with: pip install pillow") from exc
        fg = PilImage.open(neutral_path).convert("RGBA")
        bg = PilImage.new("RGBA", fg.size, (0, 255, 0, 255))
        out_still = Path(args.export_still)
        out_still.parent.mkdir(parents=True, exist_ok=True)
        PilImage.alpha_composite(bg, fg).convert("RGB").save(out_still)
        print(f"Exported green-screen First/Last-Frame still -> {out_still} ({fg.size[0]}x{fg.size[1]})")
        return

    if not args.clips_dir:
        raise SystemExit("Provide --clips-dir <dir> to process videos, or --export-still <path.png> to export a green-screen still.")

    global cv2, np, Image
    try:
        import cv2  # type: ignore[no-redef]
        import numpy as np  # type: ignore[no-redef]
        from PIL import Image  # type: ignore[no-redef]
    except ImportError as exc:
        raise SystemExit(
            f"Missing dependency ({exc}). Install with: pip install opencv-python-headless pillow numpy"
        ) from exc

    still_bgra = load_rgba(neutral_path)
    ah, aw = still_bgra.shape[:2]
    layers = json.loads(layers_path.read_text(encoding="utf-8"))
    mouth_box, face_box, head_box, cheek_box = derive_boxes(layers, aw, ah)

    if args.still:
        still_bgr_on_green = cv2.imread(args.still, cv2.IMREAD_COLOR)
        if still_bgr_on_green is None:
            raise SystemExit(f"Could not read --still image: {args.still}")
    else:
        a = still_bgra[:, :, 3:4].astype(np.float32) / 255.0
        green_bg = np.zeros((ah, aw, 3), dtype=np.float32)
        green_bg[:, :, 1] = 255.0
        still_bgr_on_green = np.clip(still_bgra[:, :, :3].astype(np.float32) * a + green_bg * (1.0 - a), 0, 255).astype(np.uint8)

    clips_dir = Path(args.clips_dir)
    out_dir = char_dir / "clips"
    out_dir.mkdir(parents=True, exist_ok=True)
    clips_json = out_dir / "clips.json"
    info = json.loads(clips_json.read_text(encoding="utf-8")) if clips_json.exists() else {}

    wanted = args.names or list(GESTURE_NAMES)
    report = {}
    for name in wanted:
        video = next((clips_dir / f"{name}{ext}" for ext in (".mp4", ".mov", ".webm") if (clips_dir / f"{name}{ext}").exists()), None)
        if video is None:
            if args.names:
                raise SystemExit(f"Video not found for gesture '{name}' in {clips_dir}")
            continue
        entry, rep = build_clip(name, video, out_dir, still_bgra, still_bgr_on_green, mouth_box, face_box, head_box, cheek_box)
        info[name] = entry
        report[name] = rep

    if not report:
        raise SystemExit(f"No gesture videos found in {clips_dir}. Expected files named like hello.mp4, nod.mp4, cheer.mp4.")

    clips_json.write_text(json.dumps(info, separators=(",", ":")), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
