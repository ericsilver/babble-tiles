"""Draw the site's own logo, favicon and share image from block letters defined on a pixel grid.

    python tools/make_logo.py

Writes docs/logo.svg (header lockup), docs/favicon.svg, docs/apple-touch-icon.png and docs/og.png.
The letters are original shapes on a 6x8 grid, so nothing here depends on an installed font and
nothing is taken from the game's artwork.
"""
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, "docs")
NAME = "Babbletiles"

GLYPH = {
    "B": ["#####.", "######", "##..##", "#####.", "#####.", "##..##", "######", "#####."],
    "A": [".####.", "######", "##..##", "##..##", "######", "######", "##..##", "##..##"],
    "L": ["##....", "##....", "##....", "##....", "##....", "##....", "######", "######"],
    "E": ["######", "######", "##....", "#####.", "#####.", "##....", "######", "######"],
    "R": ["#####.", "######", "##..##", "######", "#####.", "##.##.", "##..##", "##..##"],
    "C": [".#####", "######", "##....", "##....", "##....", "##....", "######", ".#####"],
    "K": ["##..##", "##.##.", "####..", "###...", "###...", "####..", "##.##.", "##..##"],
    "T": ["######", "######", "..##..", "..##..", "..##..", "..##..", "..##..", "..##.."],
    "I": ["######", "######", "..##..", "..##..", "..##..", "..##..", "######", "######"],
    "S": [".#####", "######", "##....", "#####.", ".#####", "....##", "######", "#####."],
}
DIGIT = {"1": [".#.", "##.", ".#.", ".#.", "###"], "3": ["###", "..#", ".##", "..#", "###"]}
POINTS = {"B": "3", "A": "1", "L": "1", "E": "1"}
NAVY, CREAM, EDGE, INK = "#10182b", "#efe2b6", "#c9b98a", "#2b2b2b"
ORANGE, ORANGE2, SHADOW = "#ff8a1e", "#c85f0a", "#070b14"


def cells(rows):
    """Merge each row's runs of # into (x, y, w) spans."""
    out = []
    for y, row in enumerate(rows):
        x = 0
        while x < len(row):
            if row[x] == "#":
                x0 = x
                while x < len(row) and row[x] == "#":
                    x += 1
                out.append((x0, y, x - x0))
            else:
                x += 1
    return out


class Canvas:
    """Collects rectangles and renders them as SVG or onto a PIL image."""

    def __init__(self, w, h, bg=None):
        self.w, self.h, self.bg, self.items = w, h, bg, []

    def rect(self, x, y, w, h, fill, rx=0):
        self.items.append((x, y, w, h, fill, rx))

    def glyph(self, rows, x, y, u, fill):
        for cx, cy, cw in cells(rows):
            self.rect(x + cx * u, y + cy * u, cw * u + 0.02 * u, u + 0.02 * u, fill)

    def block(self, ch, x, y, u, depth):
        """Letter with a solid side to the lower right."""
        for d in range(depth, 0, -1):
            self.glyph(GLYPH[ch], x + d * u * 0.25, y + d * u * 0.25, u, ORANGE2)
        self.glyph(GLYPH[ch], x, y, u, ORANGE)

    def tile(self, ch, x, y, s, digits=True):
        self.rect(x + s * 0.04, y + s * 0.07, s, s, SHADOW, s * 0.09)
        self.rect(x, y, s, s, EDGE, s * 0.09)
        self.rect(x, y, s, s * 0.93, CREAM, s * 0.09)
        u = s * 0.085
        self.glyph(GLYPH[ch], x + (s - 6 * u) / 2, y + s * 0.13, u, INK)
        if digits and ch in POINTS:
            du = s * 0.034
            self.glyph(DIGIT[POINTS[ch]], x + s - 3 * du - s * 0.07, y + s * 0.93 - 5 * du - s * 0.06, du, "#5b5340")

    def svg(self, title):
        parts = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %g %g" role="img" aria-label="%s">' % (self.w, self.h, title)]
        if self.bg:
            parts.append('<rect width="%g" height="%g" fill="%s"/>' % (self.w, self.h, self.bg))
        for x, y, w, h, fill, rx in self.items:
            parts.append('<rect x="%.2f" y="%.2f" width="%.2f" height="%.2f"%s fill="%s"/>' % (x, y, w, h, ' rx="%.2f"' % rx if rx else "", fill))
        parts.append("</svg>")
        return "".join(parts)

    def png(self, path, scale=1):
        im = Image.new("RGBA", (int(self.w * scale), int(self.h * scale)), self.bg or (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        for x, y, w, h, fill, rx in self.items:
            box = [x * scale, y * scale, (x + w) * scale, (y + h) * scale]
            if rx:
                d.rounded_rectangle(box, rx * scale, fill=fill)
            else:
                d.rectangle(box, fill=fill)
        im.save(path)


def lockup(c, x, y, s, gap=None):
    """BABBLE on six tiles, then TILES in block letters: the name reads as one word. Returns the right edge."""
    gap = s * 0.12 if gap is None else gap
    for ch in "BABBLE":
        c.tile(ch, x, y, s)
        x += s + gap
    x += s * 0.22
    u = s / 8.6
    for ch in "TILES":
        c.block(ch, x, y + s * 0.02, u, 3)
        x += 6 * u + u * 1.5
    return x


def main():
    edge = lockup(Canvas(1, 1), 1, 1, 38)                      # measure, then draw on a canvas that fits
    c = Canvas(round(edge - 38 / 8.6 * 1.5 + 38 / 8.6 * 0.75 + 1), 46)
    lockup(c, 1, 1, 38)
    open(os.path.join(SITE, "logo.svg"), "w", encoding="utf8", newline="\n").write(c.svg(NAME))
    print("logo.svg is %d x %d; at 34 high it is %d wide, at 50 high %d" % (c.w, c.h, round(c.w * 34 / c.h), round(c.w * 50 / c.h)))

    f = Canvas(64, 64, NAVY)
    f.tile("B", 9, 7, 46, digits=False)
    open(os.path.join(SITE, "favicon.svg"), "w", encoding="utf8", newline="\n").write(f.svg(NAME))
    f.png(os.path.join(SITE, "apple-touch-icon.png"), scale=180 / 64)

    # Share image, 1200 x 630: lockup, a sample rack and two lines of plain description.
    o = Canvas(1200, 630, NAVY)
    lockup(o, 70, 86, 92)
    sx = 70
    for ch in "ELBBASTILE":
        o.tile(ch, sx, 330, 62, digits=False)
        sx += 70
    for _ in range(4):
        o.rect(sx, 330, 62, 62, "#2a3450", 6)
        sx += 70
    o.png(os.path.join(SITE, "og-base.png"))
    from PIL import ImageFont
    im = Image.open(os.path.join(SITE, "og-base.png")).convert("RGB")
    d = ImageDraw.Draw(im)

    def font(size, bold=True):
        for name in (["arialbd.ttf", "segoeuib.ttf"] if bold else ["arial.ttf", "segoeui.ttf"]):
            try:
                return ImageFont.truetype(name, size)
            except OSError:
                pass
        return ImageFont.load_default()
    d.text((72, 232), "Word finder and loadout planner for Towers of Babble", font=font(40), fill="#e9eefc")
    d.text((72, 446), "Enter your letters. See every tower, harvester and modifier you can spell,", font=font(28, False), fill="#9fb0d6")
    d.text((72, 484), "with the game's stats and each level's word rules.", font=font(28, False), fill="#9fb0d6")
    d.text((72, 560), "Unofficial fan tool. Not affiliated with Everybody House Games.", font=font(22, False), fill="#6f7fa6")
    im.save(os.path.join(SITE, "og.png"), optimize=True)
    os.remove(os.path.join(SITE, "og-base.png"))
    for n in ("logo.svg", "favicon.svg", "apple-touch-icon.png", "og.png"):
        print(n, os.path.getsize(os.path.join(SITE, n)))


if __name__ == "__main__":
    main()
