"""Cut Lumi's motion clips into closed-mouth, transparent clips the window plays as her gestures.

Sources (not in this repository): green-screen clips assets/lumi-source/clips/<id>-lip.mp4 (3:4, framed like the still
assets/lumi-source/art/still.png) and the expression pictures in assets/lumi-source/art/ (see build-lumi.py).
Per frame: track the face from the still (affine), paint the clip's own mouth out, lay neutral's closed mouth on, key
the green. The result is cropped to the expression canvas (970x1280), so it
sits exactly on the stills, and written as VP9 with alpha to assets/lumi/clips/<name>.webm.
assets/lumi/clips/clips.json has, per clip and frame, where her face is (canvas -> clip pixels), so the window can lay
its mouths and eyes on her moving face.
A clip's still tail (she has settled and holds) is cut off, so gestures follow each other without waiting.
Run: python3 scripts/build-clips.py  (needs opencv-python-headless, numpy and ffmpeg with libvpx-vp9)"""
import json, subprocess, sys
import cv2
import numpy as np

SRC = "assets/lumi-source"
OUT = "assets/lumi/clips"
# gesture name → source clip, and what she does in it
CLIPS = {
    "listen": "P01",  # blinks in surprise, tilts her head, cups a hand behind her ear
    "hello": "P02",  # lights up and waves beside her face
    "nod": "P03",  # leans in and nods twice, arms down
    "point": "P04",  # index finger up, proud
    "ask": "P05",  # tilts her head far and leans in: "right?", then a closed-eye smile
    "onemore": "P06",  # one finger up beside her face: "and another thing"
    "cheer": "P07",  # small fist pump in front of her chest, nods
    "size": "P08",  # hands show "this long", then "this short"
    "me": "P09",  # sways, then a palm on her chest: "me"
    "bye": "P10",  # big wave goodbye
    "startle": "Y01",  # jolts, blank white eyes for half a second, then cups her ear
}
# Not used: Y04 (finger high, star eyes). Her mouth there is open so wide that painting it out leaves a pale smear of
# teeth.
# P10 waves to its last frame. Frame 54 matches frame 29 (about two frames' change), so she waves up to 54, then
# goes back from 29 to the first frame: the hand comes down and she ends on the still. The others end on the still.
ORDER = {"bye": list(range(55)) + list(range(29, -1, -1))}
AW, AH = 970, 1280
INFO = {}  # → clips.json
OUT_W, OUT_H = 600, 792  # 2x the 300 px she is drawn at
FACE, HEADBOX = (392, 292, 600, 470), (300, 120, 690, 500)
X0, Y0, X1, Y1 = 446, 398, 560, 470  # her mouth box

closed = cv2.imread(f"{SRC}/art/neutral.png", cv2.IMREAD_UNCHANGED)[:, :, :3].astype(np.float32)
skin = np.median(closed[372:400, 430:470].reshape(-1, 3), 0)
MASK = np.zeros((AH, AW), np.float32)
cv2.ellipse(MASK, ((X0 + X1) // 2, (Y0 + Y1) // 2), ((X1 - X0) // 2, (Y1 - Y0) // 2), 0, 0, 360, 1, -1)
MASK = cv2.GaussianBlur(MASK, (0, 0), 5)

# Clean closed-mouth patch oval from neutral.png: covers the entire mouth while staying well above her chin (y=473)
# and below her nose (y=390). Applied on every frame so even dim half-open mouths (red < 0.02) leave no grey smudge.
CLOSED_OVAL = np.zeros((AH, AW), np.float32)
cv2.ellipse(CLOSED_OVAL, (504, 434), (50, 28), 0, 0, 360, 1, -1)
CLOSED_OVAL = cv2.GaussianBlur(CLOSED_OVAL, (0, 0), 5)


def ellipse(cy_shift, fx, fy):
    m = np.zeros((AH, AW), np.uint8)
    cv2.ellipse(m, ((X0 + X1) // 2, (Y0 + Y1) // 2 + cy_shift), (int((X1 - X0) * fx), int((Y1 - Y0) * fy)), 0, 0, 360, 1, -1)
    return m


BIG, MID, CORE = ellipse(2, .62, .62), ellipse(0, .42, .34), ellipse(0, .25, .25)


def mouth_line():
    """neutral's closed mouth alone (the line), without the skin around it"""
    m = np.zeros((AH, AW), np.uint8)
    non = np.linalg.norm(closed - skin, axis=2) > 34
    m[Y0 - 6:Y1 + 6, X0 - 6:X1 + 6] = non[Y0 - 6:Y1 + 6, X0 - 6:X1 + 6]
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    cv2.drawContours(m, cs, -1, 1, -1)
    return cv2.GaussianBlur(cv2.dilate(m, np.ones((3, 3), np.uint8)).astype(np.float32), (0, 0), 1.0)


LINE = mouth_line()
STILL = cv2.resize(cv2.imread(f"{SRC}/art/neutral.png", cv2.IMREAD_UNCHANGED), (OUT_W, OUT_H),
                   interpolation=cv2.INTER_AREA)


def colour_map(first):
    """The video model draws her about 7-15% darker than the stills, and her hair more lavender, so every gesture
    would change her colours. Map the clip's first frame (her rest pose, on the stills' canvas) onto neutral's colours
    and use that mapping for every frame. Two steps, both baked into the clip:
    - Per channel, a smooth curve through 9 matched percentiles of the pixels both cover (the stills' alpha tops out
      at 254): her overall light. Matching every level made it steep in the dark navy of her collar and skirt, where
      it blew the video's faint noise up into green and purple blotches.
    - By colour, what is still off where the two line up (flat areas of both, away from lines): her hair, skin and
      clothes each get their own shift. A per-channel curve can't do that, and left her hair about 9 levels short of
      the still's blue. The shifts sit in a 3D table (one step per 8 levels) smoothed over about 12 levels, so nearby
      colours shift alike, and colours seen on few pixels shift little."""
    both = (first[:, :, 3] >= 250) & (STILL[:, :, 3] >= 250)
    q = np.linspace(2, 98, 9)
    curves = [np.interp(np.arange(256), np.percentile(first[:, :, k][both], q), np.percentile(STILL[:, :, k][both], q))
              for k in range(3)]
    curve = lambda img: np.dstack([curves[k][img[:, :, k]] for k in range(3)])
    grey = lambda img: cv2.cvtColor(np.clip(img, 0, 255).astype(np.uint8), cv2.COLOR_BGR2GRAY)
    flat = lambda img: cv2.magnitude(cv2.Sobel(grey(img), cv2.CV_32F, 1, 0), cv2.Sobel(grey(img), cv2.CV_32F, 0, 1)) < 40
    c0, still = curve(first), STILL[:, :, :3].astype(np.float64)
    pair = cv2.erode((both & flat(c0) & flat(still)).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    n = 256 // 8 + 1  # table nodes per channel, at 0, 8, ..., 256
    at = tuple(np.round(c0[pair] / 8).astype(int).T)
    shift, count = np.zeros((n, n, n, 3)), np.zeros((n, n, n))
    np.add.at(shift, at, still[pair] - c0[pair])
    np.add.at(count, at, 1)
    kernel = np.exp(-np.arange(-4, 5) ** 2 / (2 * 1.5 ** 2))
    for axis in range(3):
        shift, count = (np.apply_along_axis(lambda v: np.convolve(v, kernel, "same"), axis, t) for t in (shift, count))
    table = shift / (count + 30)[..., None]

    def apply(frame):
        c = curve(frame)
        x = np.clip(c / 8, 0, n - 1 - 1e-6)
        i, f = np.floor(x).astype(int), x - np.floor(x)
        for corner in np.ndindex(2, 2, 2):  # trilinear lookup in the table
            w = np.prod([f[..., k] if corner[k] else 1 - f[..., k] for k in range(3)], axis=0)
            c += w[..., None] * table[i[..., 0] + corner[0], i[..., 1] + corner[1], i[..., 2] + corner[2]]
        frame[:, :, :3] = np.clip(np.round(c), 0, 255).astype(np.uint8)

    return apply


def erase_mouth(fr, A, W, H, around):
    """paint the clip's own mouth out with the skin around it"""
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
    if inside.any():  # open mouth: its red inside plus the outline right around it
        keep = inside | (non & (cv2.dilate(inside.astype(np.uint8), np.ones((13, 13), np.uint8)) > 0))
    else:  # closed mouth: only the short line in the middle
        keep = touching(non) & (cv2.warpAffine(MID, A, (W, H), flags=cv2.INTER_NEAREST)[y0:y1, x0:x1] > 0)
    keep = keep.astype(np.uint8)
    if not keep.any() or keep.sum() > .55 * b.sum():  # nothing found, or a hand or hair is in the way
        return fr
    out = fr.copy()
    out[y0:y1, x0:x1] = cv2.inpaint(np.clip(roi, 0, 255).astype(np.uint8), cv2.dilate(keep, np.ones((9, 9), np.uint8)),
                                    5, cv2.INPAINT_TELEA).astype(np.float32)
    return out


to3 = lambda M: np.vstack([M, [0, 0, 1]])
box = lambda b: np.array([[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]], np.float32)


def track(frames, W, H):
    """canvas → clip affine for every frame, following her face from the still"""
    still = cv2.resize(cv2.imread(f"{SRC}/art/still.png"), (W, H), interpolation=cv2.INTER_AREA)
    sx, sy = W / 972.0, H / 1296.0
    S0 = np.array([[sx, 0, sx], [0, sy, 0]], np.float32)
    ws = 720.0 / H
    small = [cv2.cvtColor(cv2.resize(f, None, fx=ws, fy=ws, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY) for f in [still] + frames]
    Ts, lost = [np.eye(3, dtype=np.float32)], 0
    for i in range(1, len(small)):
        prev, cur, M = small[i - 1], small[i], None
        for b in (FACE, HEADBOX):
            mask = np.zeros_like(prev)
            cv2.fillConvexPoly(mask, (cv2.transform(cv2.transform(box(b)[None], S0), Ts[-1][:2])[0] * ws).astype(np.int32), 255)
            mp = cv2.transform(cv2.transform(box((X0 - 8, Y0 - 8, X1 + 8, Y1 + 8))[None], S0), Ts[-1][:2])[0] * ws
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


def build(name, cid):
    cap = cv2.VideoCapture(f"{SRC}/clips/{cid}-lip.mp4")
    fps, W, H = cap.get(cv2.CAP_PROP_FPS), int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    frames = []
    while (ok := cap.read())[0]:
        frames.append(ok[1])
    As, S0, lost = track(frames, W, H)
    # output pixel → canvas → clip, so the clip lands exactly on the stills
    to_clip = to3(S0) @ np.array([[AW / OUT_W, 0, 0], [0, AH / OUT_H, 0], [0, 0, 1]], np.float32)
    ck = (430, 372, 470, 400)  # a patch of cheek under her eyes, for the skin colour
    s_mean = closed[ck[1]:ck[3], ck[0]:ck[2]].reshape(-1, 3).mean(0)
    kept = 0
    out, mouth, gain = [], [], []
    for fr, A in ((frames[k], As[k]) for k in ORDER.get(name, range(len(frames)))):
        f = fr.astype(np.float32)
        wm = cv2.warpAffine(MASK, A, (W, H), flags=cv2.INTER_LINEAR)
        red = float((((f[:, :, 2] - f[:, :, 1]) > 55) * wm).sum() / max(wm.sum(), 1))
        c0, c1 = (A @ np.array([ck[0], ck[1], 1.0])).astype(int), (A @ np.array([ck[2], ck[3], 1.0])).astype(int)
        v = f[min(c0[1], c1[1]):max(c0[1], c1[1]) + 1, min(c0[0], c1[0]):max(c0[0], c1[0]) + 1].reshape(-1, 3)
        g = np.clip(v.mean(0) / s_mean, .9, 1.1) if len(v) else np.ones(3)
        if red >= .02:
            f = erase_mouth(f, A, W, H, v.mean(0) if len(v) else s_mean)
        else:
            kept += 1
        # Always lay neutral's clean skin-matched closed mouth oval on top, so neither dark half-open mouths
        # nor TELEA inpainting leave a grey smudge on any frame.
        co = cv2.warpAffine(CLOSED_OVAL, A, (W, H), flags=cv2.INTER_LINEAR)[:, :, None]
        f = f * (1 - co) + cv2.warpAffine(closed * g, A, (W, H), flags=cv2.INTER_LINEAR) * co
        b, gg, r = f[:, :, 0], f[:, :, 1], f[:, :, 2]
        alpha = 1 - np.clip((gg - np.maximum(r, b) - 28) / 46, 0, 1)  # key the green
        f[:, :, 1] = np.minimum(gg, np.maximum(r, b) + 6)  # and take the green spill off her edges
        bgra = np.dstack([np.clip(f, 0, 255), alpha * 255]).astype(np.uint8)
        out.append(cv2.warpAffine(bgra, to_clip[:2], (OUT_W, OUT_H), flags=cv2.INTER_AREA | cv2.WARP_INVERSE_MAP))
        mouth.append((np.linalg.inv(to_clip) @ to3(A))[:2])  # canvas -> clip pixels: where the window draws her face
        gain.append(float(g.mean()))
    # cut the still tail: from her biggest move on, the first frame after which she no longer changes
    small = np.array([cv2.resize(o, (OUT_W // 4, OUT_H // 4), interpolation=cv2.INTER_AREA) for o in out], np.float32) / 255
    small = np.concatenate([small[..., :3] * small[..., 3:], small[..., 3:]], -1)
    rest = np.abs(small - small[-1]).mean((1, 2, 3)) * 1000  # how far each frame is from where she settles
    peak = int(np.argmax(rest))
    settled = next(i for i in range(peak, len(rest)) if rest[i:].max() <= 4)
    end = len(out) if name in ORDER else min(len(out), settled + 3)
    recolour = colour_map(out[0])
    for o in out[:end]:
        recolour(o)
    dst = f"{OUT}/{name}.webm"
    ff = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", f"{OUT_W}x{OUT_H}", "-r", str(fps),
                           "-i", "-", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "32", "-row-mt", "1", "-an", dst],
                          stdin=subprocess.PIPE)
    for o in out[:end]:
        ff.stdin.write(o.tobytes())
    ff.stdin.close()
    ff.wait()
    # the face layers' light: relative to the first frame, which the colour mapping now matches to the stills
    INFO[name] = dict(fps=fps, frames=end, gain=[round(x / gain[0], 3) for x in gain[:end]],
                      face=[[round(float(x), 4 if i % 3 < 2 else 2) for i, x in enumerate(M.ravel())] for M in mouth[:end]])
    first_shift = float(np.abs(As[0] @ np.array([503, 428, 1.0]) - S0 @ np.array([503, 428, 1.0])).max() / (W / 972.0))
    return dict(clip=cid, frames=end, fps=round(fps, 2), seconds=round(end / fps, 2), lost=lost,
                start_shift_px=round(first_shift, 1), mouth_already_closed=kept)


if __name__ == "__main__":
    import os
    os.makedirs(OUT, exist_ok=True)
    try:
        INFO.update(json.load(open(f"{OUT}/clips.json")))
    except FileNotFoundError:
        pass
    report = {name: build(name, cid) for name, cid in CLIPS.items() if not sys.argv[1:] or name in sys.argv[1:]}
    json.dump({k: INFO[k] for k in CLIPS if k in INFO}, open(f"{OUT}/clips.json", "w"), separators=(",", ":"))
    print(json.dumps(report, indent=1))
