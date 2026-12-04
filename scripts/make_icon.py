"""Generate the viewer icon: a document on a rounded gradient tile.

Produces ``assets/markdown-reader.png`` (window icon) and
``assets/markdown-reader.ico`` (Explorer / context menu icon) from one drawing.
Run with the bundled Python: python scripts/make_icon.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
SCALE = 4  # draw large, downsample for smooth edges


def gradient(size: int, top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    image = Image.new("RGB", (size, size))
    draw = ImageDraw.Draw(image)
    for y in range(size):
        ratio = y / max(1, size - 1)
        color = tuple(round(top[i] + (bottom[i] - top[i]) * ratio) for i in range(3))
        draw.line([(0, y), (size, y)], fill=color)
    return image


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return mask


def draw_icon(size: int) -> Image.Image:
    canvas = gradient(size, (99, 102, 241), (37, 99, 235)).convert("RGBA")
    canvas.putalpha(rounded_mask(size, round(size * 0.22)))

    draw = ImageDraw.Draw(canvas)
    unit = size / 24.0

    def p(value: float) -> float:
        return value * unit

    # One white M with rounded joins: the same mark the title bar shows, so the
    # executable, the window and the tile are recognisably the same icon.
    stroke = max(1, round(p(2.0)))
    mark = [
        (p(7.1), p(16.4)),
        (p(7.1), p(8.2)),
        (p(12.0), p(12.6)),
        (p(16.9), p(8.2)),
        (p(16.9), p(16.4)),
    ]
    draw.line(mark, fill=(255, 255, 255, 255), width=stroke, joint="curve")
    for x, y in (mark[0], mark[1], mark[2], mark[3], mark[4]):
        radius = stroke / 2
        draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=(255, 255, 255, 255))
    return canvas


def main() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)
    big = draw_icon(256 * SCALE)
    big = big.resize((256, 256), Image.LANCZOS)
    big.save(ASSETS / "markdown-reader.png")

    sizes = [16, 24, 32, 48, 64, 128, 256]
    frames = [big.resize((size, size), Image.LANCZOS) for size in sizes]
    frames[-1].save(ASSETS / "markdown-reader.ico", format="ICO", sizes=[(s, s) for s in sizes], append_images=frames[:-1])
    print(f"wrote {ASSETS / 'markdown-reader.png'} and {ASSETS / 'markdown-reader.ico'}")


if __name__ == "__main__":
    main()
