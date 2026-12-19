"""Makes the web version's icons in public/ from assets/icon.png.

Run from the repository root after changing the app icon:

    python3 scripts/make-web-icons.py

Needs Pillow (pip install pillow). Home-screen icons get a white background:
iPhones draw a transparent icon on black. The maskable icon shrinks the
artwork so Android's round and squircle masks don't clip it.
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "assets" / "icon.png"
OUT = ROOT / "public"
BACKGROUND = (255, 255, 255, 255)


def on_background(art: Image.Image, size: int, scale: float = 1.0) -> Image.Image:
    """The artwork centred on white at `size` px, drawn at `scale` of full size."""
    canvas = Image.new("RGBA", (size, size), BACKGROUND)
    inner = round(size * scale)
    resized = art.resize((inner, inner), Image.LANCZOS)
    offset = (size - inner) // 2
    canvas.alpha_composite(resized, (offset, offset))
    return canvas.convert("RGB")


def main() -> None:
    art = Image.open(SOURCE).convert("RGBA")
    (OUT / "icons").mkdir(parents=True, exist_ok=True)
    on_background(art, 180).save(OUT / "icons" / "apple-touch-icon.png", optimize=True)
    on_background(art, 192).save(OUT / "icons" / "icon-192.png", optimize=True)
    on_background(art, 512).save(OUT / "icons" / "icon-512.png", optimize=True)
    on_background(art, 512, scale=0.85).save(OUT / "icons" / "maskable-512.png", optimize=True)
    # Browser tab icon: transparent, cropped to the artwork so it reads at 32 px.
    box = art.getbbox()
    side = max(box[2] - box[0], box[3] - box[1])
    cx, cy = (box[0] + box[2]) // 2, (box[1] + box[3]) // 2
    square = art.crop((cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2))
    square.resize((48, 48), Image.LANCZOS).save(OUT / "favicon.png", optimize=True)


if __name__ == "__main__":
    main()
