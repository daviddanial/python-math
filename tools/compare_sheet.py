#!/usr/bin/env python3
"""Put a reference photo and a render side by side, for the facade check.

    python3 tools/compare_sheet.py PHOTO RENDER OUT [--title "Photo 1 - front from below"]
    python3 tools/compare_sheet.py PHOTO RENDER OUT --overlay 0.5   # also add a 50 % blend panel

Both pictures are scaled to the same height. A thin grid (10 x 10) is drawn on
both, so band ends, floor lines and the corner column can be compared by eye.
The sheet is for checking only: keep it out of the published app and the GLB
(photos may show other people's signs or belong to someone else).
Needs Pillow (pip install pillow).
"""
import argparse
import sys

from PIL import Image, ImageDraw, ImageFont

H = 720
PAD = 16
BAR = 44


def font(size):
    for name in ("DejaVuSans.ttf", "Arial.ttf", "LiberationSans-Regular.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default()


def fit(path, height):
    im = Image.open(path).convert("RGB")
    w = round(im.width * height / im.height)
    return im.resize((w, height), Image.LANCZOS)


def grid(im, n=10):
    d = ImageDraw.Draw(im, "RGBA")
    for i in range(1, n):
        x = im.width * i / n
        y = im.height * i / n
        d.line([(x, 0), (x, im.height)], fill=(255, 64, 64, 70), width=1)
        d.line([(0, y), (im.width, y)], fill=(255, 64, 64, 70), width=1)
    return im


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("photo")
    ap.add_argument("render")
    ap.add_argument("out")
    ap.add_argument("--title", default="")
    ap.add_argument("--height", type=int, default=H)
    ap.add_argument("--overlay", type=float, default=0.0, help="0..1: add a blended panel (render over photo)")
    ap.add_argument("--no-grid", action="store_true")
    a = ap.parse_args(argv)

    photo = fit(a.photo, a.height)
    render = fit(a.render, a.height)
    panels = [("Reference photo", photo), ("Blender render", render)]
    if a.overlay > 0:
        r2 = render.resize(photo.size, Image.LANCZOS)
        panels.append((f"Overlay {int(a.overlay * 100)} %", Image.blend(photo, r2, a.overlay)))
    if not a.no_grid:
        panels = [(t, grid(p.copy())) for t, p in panels]

    W = sum(p.width for _, p in panels) + PAD * (len(panels) + 1)
    top = BAR + (BAR if a.title else 0)
    sheet = Image.new("RGB", (W, a.height + top + PAD), (24, 26, 30))
    d = ImageDraw.Draw(sheet)
    if a.title:
        d.text((PAD, 10), a.title, fill=(240, 240, 240), font=font(24))
    x = PAD
    for label, p in panels:
        d.text((x, top - BAR + 12), label, fill=(200, 205, 210), font=font(18))
        sheet.paste(p, (x, top))
        x += p.width + PAD
    sheet.save(a.out, quality=90)
    print(f"wrote {a.out} ({sheet.width}x{sheet.height})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
