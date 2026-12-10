"""Cut Lumi's layers from Larissa's expression sheet (animated-waffle branch
larissa/aniwaffle-lumi-update-1209, docs/lumi-update/assets/expr, 970x1280, one canvas).

base = neutral. Mouth boxes and the closed/half/wide choice follow her pipeline_d.py
(closed = neutral, half = mouth-open, wide = smile-open). Blink = proud's closed eyes. The tag faces take only eyes, brows and blush (her mouth still follows the voice):
proud, surprised, and the bigger laugh, sparkle, startled (library/expressions in her 12-09 23:59 commit).
Run: python3 scripts/build-lumi.py  (needs Pillow and numpy)"""
import json
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SRC = "assets/lumi-source/larissa-lumi-update-1209/expr"
OUT = "assets/lumi"
load = lambda n: np.asarray(Image.open(f"{SRC}/{n}.png").convert("RGBA")).astype(np.float32)
neutral = load("neutral")
H, W = neutral.shape[:2]


def ellipse(box, feather):
    x0, y0, x1, y1 = box
    yy, xx = np.mgrid[0:H, 0:W]
    m = (((xx - (x0 + x1) / 2) / ((x1 - x0) / 2)) ** 2 + (((yy - (y0 + y1) / 2) / ((y1 - y0) / 2)) ** 2) <= 1)
    return np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(feather))) / 255


def layer(name, mask, pad=8):
    img = load(name)
    img[..., 3] *= mask
    ys, xs = np.nonzero(mask > 0.004)
    box = [int(xs.min()) - pad, int(ys.min()) - pad, int(xs.max()) + pad + 1, int(ys.max()) + pad + 1]
    Image.fromarray(img.clip(0, 255).astype(np.uint8)).crop(box).save(f"{OUT}/{name}.webp", lossless=True)
    return box


def eyes(name):
    """Where `name` differs from neutral above the mouth: her eyes, brows and blush, feathered. Her own mouth is left
    out (laugh and sparkle open it up to y 389): the mouth always follows the voice."""
    diff = np.abs(load(name)[..., :3] - neutral[..., :3]).sum(2) > 24
    diff[:290], diff[402:] = False, False
    diff[378:, 448:570] = False                              # her drawn mouths, widest (laugh, sparkle) plus a margin
    grown = Image.fromarray((diff * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(15))
    return np.asarray(grown.filter(ImageFilter.GaussianBlur(3))) / 255 * (1 - ellipse((440, 382, 576, 486), 4))


mouth = ellipse((446, 398, 560, 470), 5)                    # Larissa's mouth box
Image.fromarray(neutral.astype(np.uint8)).save(f"{OUT}/neutral.webp", lossless=True)
boxes = {"size": [W, H], "mouth-open": layer("mouth-open", mouth), "smile-open": layer("smile-open", mouth),
         **{name: layer(name, eyes(name)) for name in ("proud", "surprised", "laugh", "sparkle", "startled")}}
json.dump(boxes, open(f"{OUT}/layers.json", "w"))
# Menu bar icon: her face framed by her hair, in a circle (drawn 8x larger, then scaled down, for a smooth edge).
face = Image.open(f"{SRC}/neutral.png").convert("RGBA").crop((340, 190, 650, 500))
for size, name in ((18, "tray.png"), (36, "tray@2x.png")):
    icon = face.resize((size, size), Image.LANCZOS)
    disc = Image.new("L", (size * 8, size * 8), 0)
    ImageDraw.Draw(disc).ellipse((0, 0, size * 8 - 1, size * 8 - 1), fill=255)
    icon.putalpha(Image.fromarray(np.minimum(np.asarray(icon.getchannel("A")), np.asarray(disc.resize((size, size), Image.LANCZOS)))))
    icon.save(f"{OUT}/{name}")
face.resize((176, 176), Image.LANCZOS).save(f"{OUT}/avatar.png")   # Settings header: 44 px, sharp up to 4x (the page rounds it)
print(boxes)

# App icon: her head on a light rounded square, macOS proportions (824 px tile in a 1024 canvas).
tile, r = 824, 185
bg = Image.linear_gradient("L").resize((tile, tile))
bg = Image.merge("RGB", [bg.point(lambda v: int(a + (b - a) * v / 255)) for a, b in ((226, 255), (234, 236), (255, 246))])
head = Image.open(f"{SRC}/neutral.png").convert("RGBA").crop((246, 150, 746, 650)).resize((tile, tile), Image.LANCZOS)
bg.paste(head, (0, 0), head)
mask = Image.new("L", (tile, tile))
ImageDraw.Draw(mask).rounded_rectangle((0, 0, tile - 1, tile - 1), r, fill=255)
icon = Image.new("RGBA", (1024, 1024))
icon.paste(bg, (100, 100), mask)
icon.save("build/icon.png")
