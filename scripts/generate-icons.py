"""
Generate all MyWord desktop, tray, ICO, and NSIS installer icon assets from
the SSOT vector sources:
  - src-tauri/icons/app-icon.svg
  - src-tauri/icons/tray-icon.svg

Uses headless Chromium (Edge/Chrome) for browser-grade SVG rendering with
transparent backgrounds, then Pillow Lanczos resampling for crisp outputs.
"""

from __future__ import annotations

import os
import struct
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = REPO_ROOT / "src-tauri" / "icons"

BROWSER_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
]


def find_browser() -> str:
    for path in BROWSER_CANDIDATES:
        if os.path.exists(path):
            return path
    raise RuntimeError("No headless Chromium (Edge/Chrome) found for SVG rasterization")


def render_svg_to_rgba(svg_path: Path, size: int) -> Image.Image:
    browser = find_browser()
    svg_text = svg_path.read_text(encoding="utf-8")

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        html_path = tmp_dir / "render.html"
        out_png = tmp_dir / "shot.png"

        html = f"""<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {{
    margin: 0;
    padding: 0;
    width: {size}px;
    height: {size}px;
    overflow: hidden;
    background: transparent;
  }}
  svg {{
    display: block;
    width: {size}px;
    height: {size}px;
  }}
</style>
</head>
<body>{svg_text}</body>
</html>
"""
        html_path.write_text(html, encoding="utf-8")

        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--default-background-color=00000000",
            "--force-device-scale-factor=1",
            f"--window-size={size},{size}",
            f"--screenshot={out_png}",
            html_path.as_uri(),
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        img = Image.open(out_png).convert("RGBA")
        if img.size != (size, size):
            img = img.crop((0, 0, size, size))
        return img


def save_png(img: Image.Image, target: Path, size: int) -> None:
    resized = img.resize((size, size), Image.Resampling.LANCZOS) if img.size != (size, size) else img
    resized.save(target, format="PNG", optimize=True)


def save_multi_frame_ico(frames: list[Image.Image], target: Path) -> None:
    """Write a PNG-in-ICO file containing full RGBA frames (16..256)."""
    png_blobs: list[tuple[int, int, bytes]] = []
    for frame in frames:
        import io

        buf = io.BytesIO()
        frame.save(buf, format="PNG", optimize=True)
        w, h = frame.size
        png_blobs.append((w, h, buf.getvalue()))

    header = struct.pack("<HHH", 0, 1, len(png_blobs))
    entries = bytearray()
    offset = 6 + 16 * len(png_blobs)
    for w, h, blob in png_blobs:
        bw = 0 if w >= 256 else w
        bh = 0 if h >= 256 else h
        entries.extend(struct.pack("<BBBBHHII", bw, bh, 0, 0, 1, 32, len(blob), offset))
        offset += len(blob)

    with target.open("wb") as f:
        f.write(header)
        f.write(entries)
        for _, _, blob in png_blobs:
            f.write(blob)


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            r"C:\Windows\Fonts\seguisb.ttf",
            r"C:\Windows\Fonts\segoeuib.ttf",
            r"C:\Windows\Fonts\msyhbd.ttc",
        ]
        if bold
        else [
            r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\msyh.ttc",
        ]
    )
    for fp in candidates:
        if os.path.exists(fp):
            try:
                return ImageFont.truetype(fp, size)
            except OSError:
                continue
    return ImageFont.load_default()


def generate_nsis_header(app_icon: Image.Image, target: Path) -> None:
    """150x57 24-bit BMP — Porcelain White header with subtle cool accent & app icon."""
    w, h = 150, 57
    img = Image.new("RGB", (w, h), (255, 255, 255))
    draw = ImageDraw.Draw(img)

    # Subtle vertical porcelain wash
    for y in range(h):
        t = y / max(h - 1, 1)
        r = int(255 - 8 * t)
        g = int(255 - 6 * t)
        b = int(255 - 2 * t)
        draw.line([(0, y), (w, y)], fill=(r, g, b))

    # Thin porcelain-indigo top accent & soft bottom separator
    draw.rectangle([(0, 0), (w - 1, 2)], fill=(59, 91, 219))
    draw.line([(0, h - 1), (w - 1, h - 1)], fill=(224, 230, 240))

    # Place crisp 40x40 app icon on the right side
    icon_40 = app_icon.resize((40, 40), Image.Resampling.LANCZOS)
    img.paste(icon_40, (w - 40 - 12, (h - 40) // 2 + 1), icon_40)

    img.save(target, format="BMP")


def generate_nsis_sidebar(app_icon: Image.Image, target: Path) -> None:
    """164x314 24-bit BMP — Porcelain White-to-Ice-Indigo sidebar with brand icon & wordmark."""
    w, h = 164, 314
    img = Image.new("RGB", (w, h), (255, 255, 255))
    draw = ImageDraw.Draw(img)

    for y in range(h):
        t = y / max(h - 1, 1)
        r = int(252 - 18 * t)
        g = int(253 - 14 * t)
        b = int(255 - 4 * t)
        draw.line([(0, y), (w, y)], fill=(r, g, b))

    # Subtle top indigo accent strip & right border line
    draw.rectangle([(0, 0), (w - 1, 3)], fill=(59, 91, 219))
    draw.line([(w - 1, 0), (w - 1, h - 1)], fill=(218, 226, 240))

    # Centered 92x92 icon
    icon_92 = app_icon.resize((92, 92), Image.Resampling.LANCZOS)
    img.paste(icon_92, ((w - 92) // 2, 72), icon_92)

    # Brand wordmark & subtle subtitle
    title_font = load_font(20, bold=True)
    sub_font = load_font(11, bold=False)

    title = "MyWord"
    tb = draw.textbbox((0, 0), title, font=title_font)
    tw = tb[2] - tb[0]
    draw.text(((w - tw) // 2, 178), title, fill=(29, 33, 41), font=title_font)

    subtitle = "Porcelain Notes"
    sb = draw.textbbox((0, 0), subtitle, font=sub_font)
    sw = sb[2] - sb[0]
    draw.text(((w - sw) // 2, 206), subtitle, fill=(104, 117, 140), font=sub_font)

    # Decorative minimal pill line
    draw.rounded_rectangle([(w // 2 - 18, 234), (w // 2 + 18, 237)], radius=2, fill=(59, 91, 219))

    img.save(target, format="BMP")


def main() -> None:
    app_svg = ICONS_DIR / "app-icon.svg"
    tray_svg = ICONS_DIR / "tray-icon.svg"

    print("Rendering app-icon.svg at 1024x1024...")
    app_master = render_svg_to_rgba(app_svg, 1024)

    print("Rendering tray-icon.svg at 256x256...")
    tray_master = render_svg_to_rgba(tray_svg, 256)

    save_png(app_master, ICONS_DIR / "icon.png", 512)
    save_png(app_master, ICONS_DIR / "128x128@2x.png", 256)
    save_png(app_master, ICONS_DIR / "128x128.png", 128)
    save_png(app_master, ICONS_DIR / "32x32.png", 32)
    save_png(tray_master, ICONS_DIR / "tray-icon.png", 32)

    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    ico_frames = [
        (tray_master if s <= 24 else app_master).resize((s, s), Image.Resampling.LANCZOS)
        for s in ico_sizes
    ]
    save_multi_frame_ico(ico_frames, ICONS_DIR / "icon.ico")

    generate_nsis_header(app_master, ICONS_DIR / "nsis-header.bmp")
    generate_nsis_sidebar(app_master, ICONS_DIR / "nsis-sidebar.bmp")

    # Verify dimensions & modes
    checks = [
        ("icon.png", (512, 512), "RGBA"),
        ("128x128@2x.png", (256, 256), "RGBA"),
        ("128x128.png", (128, 128), "RGBA"),
        ("32x32.png", (32, 32), "RGBA"),
        ("tray-icon.png", (32, 32), "RGBA"),
        ("nsis-header.bmp", (150, 57), "RGB"),
        ("nsis-sidebar.bmp", (164, 314), "RGB"),
    ]
    for name, expected_size, expected_mode in checks:
        p = ICONS_DIR / name
        with Image.open(p) as im:
            assert im.size == expected_size, f"{name}: got {im.size}, expected {expected_size}"
            assert im.mode == expected_mode, f"{name}: got {im.mode}, expected {expected_mode}"
            print(f"OK {name}: {im.size} {im.mode} ({p.stat().st_size} bytes)")

    ico_path = ICONS_DIR / "icon.ico"
    print(f"OK icon.ico: {ico_sizes} ({ico_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
