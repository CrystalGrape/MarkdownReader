"""Generate the MSIX visual assets from the app icon.

MSIX needs a fixed set of images (Store logo, square tiles, wide tile, splash) and
Windows picks the closest scale variant. Everything here is derived from one
drawing so the package, the executable and the taskbar all look the same.

Run with the bundled Python: python scripts/make_store_assets.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from make_icon import draw_icon

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "msix"
SCALE = 4

TITLE = "Markdown 阅读器"
FONT_BOLD = "C:/Windows/Fonts/msyhbd.ttc"
FONT_REGULAR = "C:/Windows/Fonts/msyh.ttc"


def font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont:
    try:
        return ImageFont.truetype(FONT_BOLD if bold else FONT_REGULAR, size)
    except OSError:
        return ImageFont.load_default()


def icon(size: int) -> Image.Image:
    """The app icon rendered at `size` pixels with smooth edges."""
    return draw_icon(size * SCALE).resize((size, size), Image.LANCZOS)


def on_transparent(size: int, ratio: float) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    inner = max(1, round(size * ratio))
    art = icon(inner)
    offset = ((size - inner) // 2, (size - inner) // 2)
    canvas.alpha_composite(art, offset)
    return canvas


def gradient_background(size: tuple[int, int]) -> Image.Image:
    width, height = size
    canvas = Image.new("RGB", (width, height))
    draw = ImageDraw.Draw(canvas)
    top = (99, 102, 241)
    bottom = (37, 99, 235)
    for y in range(height):
        ratio = y / max(1, height - 1)
        color = tuple(round(top[index] + (bottom[index] - top[index]) * ratio) for index in range(3))
        draw.line([(0, y), (width, y)], fill=color)
    mask = Image.new("L", (width, height), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, width - 1, height - 1], radius=round(min(size) * 0.08), fill=255)
    result = canvas.convert("RGBA")
    result.putalpha(mask)
    return result


def wide_tile() -> Image.Image:
    width, height = 310, 150
    canvas = gradient_background((width, height))
    art = icon(88)
    canvas.alpha_composite(art, (24, (height - 88) // 2))
    draw = ImageDraw.Draw(canvas)
    draw.text((128, 50), "Markdown", font=font(24, True), fill=(255, 255, 255, 255))
    draw.text((128, 80), "阅读器", font=font(19, False), fill=(255, 255, 255, 235))
    return canvas


def splash() -> Image.Image:
    width, height = 620, 300
    canvas = gradient_background((width, height))
    art = icon(112)
    canvas.alpha_composite(art, ((width - 112) // 2, 62))
    draw = ImageDraw.Draw(canvas)
    text = "Markdown 阅读器"
    box = draw.textbbox((0, 0), text, font=font(26, True))
    draw.text(((width - (box[2] - box[0])) / 2, 196), text, font=font(26, True), fill=(255, 255, 255, 245))
    return canvas


def save(image: Image.Image, name: str) -> None:
    image.save(OUT / name)
    print(f"  {name} {image.width}x{image.height}")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)

    save(on_transparent(44, 1.0), "Square44x44Logo.png")
    save(on_transparent(88, 1.0), "Square44x44Logo.scale-200.png")
    for target in (16, 24, 32, 48, 256):
        save(on_transparent(target, 1.0), f"Square44x44Logo.targetsize-{target}.png")
        save(on_transparent(target, 1.0), f"Square44x44Logo.targetsize-{target}_altform-unplated.png")

    save(on_transparent(150, 0.74), "Square150x150Logo.png")
    save(on_transparent(300, 0.74), "Square150x150Logo.scale-200.png")
    save(on_transparent(310, 0.74), "Square310x310Logo.png")
    save(on_transparent(620, 0.74), "Square310x310Logo.scale-200.png")
    save(on_transparent(50, 1.0), "StoreLogo.png")
    save(on_transparent(100, 1.0), "StoreLogo.scale-200.png")

    save(wide_tile(), "Wide310x150Logo.png")
    save(wide_tile().resize((620, 300), Image.LANCZOS), "Wide310x150Logo.scale-200.png")
    save(splash(), "SplashScreen.png")
    save(splash().resize((1240, 600), Image.LANCZOS), "SplashScreen.scale-200.png")

    print(f"\nMSIX assets written to {OUT}")


if __name__ == "__main__":
    main()
