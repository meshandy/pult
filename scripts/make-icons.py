"""Draws Pult's app icons into public/icons (run: python3 scripts/make-icons.py)."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

NAVY = (29, 53, 87)
WHITE = (255, 255, 255)
RED = (230, 57, 70)
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
OUT = Path(__file__).resolve().parent.parent / "public" / "icons"


def draw(size, rounded, scale):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0) if rounded else NAVY + (255,))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.22), fill=NAVY)
    font = ImageFont.truetype(FONT, int(size * 0.62 * scale))
    box = d.textbbox((0, 0), "P", font=font)
    w, h = box[2] - box[0], box[3] - box[1]
    x = (size - w) / 2 - box[0] - size * 0.03 * scale
    y = (size - h) / 2 - box[1]
    d.text((x, y), "P", font=font, fill=WHITE)
    r = size * 0.09 * scale
    cx, cy = size / 2 + size * 0.2 * scale, size / 2 - size * 0.2 * scale
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=RED, outline=NAVY, width=max(2, int(size * 0.02)))
    return img


OUT.mkdir(parents=True, exist_ok=True)
draw(192, True, 1).save(OUT / "icon-192.png")
draw(512, True, 1).save(OUT / "icon-512.png")
draw(512, False, 0.78).save(OUT / "icon-512-maskable.png")
draw(180, False, 1).convert("RGB").save(OUT / "apple-touch-icon.png")
print("icons written to", OUT)
