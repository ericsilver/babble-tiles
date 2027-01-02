"""Test pictures for the screenshot reader, as raw RGBA files Node can read without an image library.

    python tools/make_reader_cases.py

Takes the game screenshots in design/ref and writes, under build/reader/cases, each one as it is
plus variants a real capture can produce: other resolutions, a windowed game on a larger desktop,
and JPEG recompression. Each case is <name>.rgba with a line in cases.tsv:
    name  width  height  expected rack  expected level name

Pictures of the running game in design/ref/live get the sizes a shared window arrives at.

It also draws made-up racks (names starting "synth_") holding every letter, in the game's tile
layout, in several bold fonts installed with Windows. The pictures of the game cover 20 letters;
these cover the rest, in typefaces that differ from the game's more than Arial does.
"""
import io
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REF = os.path.join(ROOT, "design", "ref")
OUT = os.path.join(ROOT, "build", "reader", "cases")
# screenshot -> (rack as shown left to right, level name shown at the top left)
TRUTH = {
    "ss0": ("erwygrebgepuoo", "censorable"),
    "ss2": ("uu", "limitable"),
    "ss4": ("", "nondefense"),      # rack empty; a dialog dims the screen
    "ss5": ("ieeqhrlddgyegx", "prostate"),
    "ss6": ("", ""),                # the Level Preview screen: no rack, no in-level name
}


# Pictures of the running game, kept in design/ref/live: name -> (rack, level name). live0 and live1 are the
# game's window alone (2560 x 1080, a wide window: the bottom bar is centred and the map runs past it on both
# sides); live0c is the same moment as a browser delivers a shared window, title bar included.
# Pictures added later are listed in design/ref/live/more.tsv, beside the pictures: a rack of 16 tiles with
# upgraded letters in a row 17 slots wide, a rack dimmed by the game, and two rows with tinted tiles leading the second.
LIVE = {
    "live0": ("ttikieqrta", "achalasia"),
    "live1": ("autmvvluiw", "achalasia"),
    "live0c": ("ttikieqrta", "achalasia"),
}

SYNTH_FONTS = {"arial": "arialbd.ttf", "segoe": "segoeuib.ttf", "tahoma": "tahomabd.ttf", "verdana": "verdanab.ttf",
               "trebuchet": "trebucbd.ttf", "calibri": "calibrib.ttf"}
POINTS = dict(zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ", [1, 3, 3, 2, 1, 4, 2, 4, 1, 8, 5, 1, 3, 1, 1, 3, 10, 1, 1, 1, 1, 4, 4, 8, 4, 10]))


def synthetic(font_file):
    """A 1920 x 1080 picture with two rack rows, A-N and O-Z, drawn the way the game lays tiles out."""
    fonts = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts")
    size = 20
    while ImageFont.truetype(os.path.join(fonts, font_file), size + 1).getbbox("H")[3] - ImageFont.truetype(os.path.join(fonts, font_file), size + 1).getbbox("H")[1] <= 25:
        size += 1
    font = ImageFont.truetype(os.path.join(fonts, font_file), size)
    small = ImageFont.truetype(os.path.join(fonts, "arial.ttf"), 9)
    im = Image.new("RGB", (1920, 1080), (203, 222, 160))          # map green above the bar
    dr = ImageDraw.Draw(im)
    dr.rectangle([0, 880, 1919, 1079], fill=(240, 240, 240))       # the gray bar
    for row, text in enumerate(("ABCDEFGHIJKLMN", "OPQRSTUVWXYZ")):
        for col, ch in enumerate(text):
            x, y = 545 + 64 * col, 939 + 64 * row
            dr.rectangle([x, y, x + 54, y + 54], fill=(232, 220, 168))
            dr.rectangle([x, y + 52, x + 54, y + 54], fill=(177, 170, 124))
            box = font.getbbox(ch)
            dr.text((x + 27.5 - (box[0] + box[2]) / 2, y + 28.5 - (box[1] + box[3]) / 2), ch, font=font, fill=(2, 2, 2))
            if ch in POINTS:
                dr.text((x + 52, y + 51), str(POINTS[ch]), font=small, fill=(60, 56, 44), anchor="rs")
    return im


def main():
    os.makedirs(OUT, exist_ok=True)
    lines = []

    def put(name, im, rack, level):
        im = im.convert("RGBA")
        with open(os.path.join(OUT, name + ".rgba"), "wb") as f:
            f.write(im.tobytes())
        lines.append("\t".join([name, str(im.width), str(im.height), rack, level]))

    for base, (rack, level) in TRUTH.items():
        im = Image.open(os.path.join(REF, base + ".jpg")).convert("RGB")
        put(base, im, rack, level)
        for label, scale in (("720p", 1280 / 1920), ("900p", 1600 / 1920), ("1440p", 2560 / 1920), ("4k", 2.0)):
            put("%s_%s" % (base, label), im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS), rack, level)
        # a 1600 x 900 game window on a 2560 x 1440 desktop, with a title bar above it
        desk = Image.new("RGB", (2560, 1440), (30, 34, 44))
        win = im.resize((1600, 900), Image.LANCZOS)
        desk.paste(Image.new("RGB", (1600, 31), (250, 250, 250)), (300, 169))
        desk.paste(win, (300, 200))
        put(base + "_windowed", desk, rack, level)
        # a second pass through JPEG at low quality
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=45)
        put(base + "_jpeg45", Image.open(io.BytesIO(buf.getvalue())), rack, level)
    live = dict(LIVE)
    more = os.path.join(REF, "live", "more.tsv")       # later pictures: name, rack, level name, tab separated
    if os.path.exists(more):
        for line in open(more, encoding="utf8"):
            p = line.rstrip("\n").split("\t")
            if len(p) >= 3 and not line.startswith("#"):
                live[p[0]] = (p[1], p[2])
    for base, (rack, level) in live.items():
        im = Image.open(os.path.join(REF, "live", base + ".png")).convert("RGB")
        put(base, im, rack, level)
        # the sizes a shared window can arrive at, and a smaller and a larger window
        for label, width in (("w1920", 1920), ("w1280", 1280), ("w3413", 3413)):
            put("%s_%s" % (base, label), im.resize((width, round(im.height * width / im.width)), Image.BILINEAR if width < im.width else Image.LANCZOS), rack, level)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=45)
        put(base + "_jpeg45", Image.open(io.BytesIO(buf.getvalue())), rack, level)
    for label, font_file in SYNTH_FONTS.items():
        im = synthetic(font_file)
        put("synth_" + label, im, "abcdefghijklmnopqrstuvwxyz", "")
        put("synth_%s_720p" % label, im.resize((1280, 720), Image.LANCZOS), "abcdefghijklmnopqrstuvwxyz", "")
    with open(os.path.join(OUT, "cases.tsv"), "w", encoding="utf8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    print(len(lines), "cases in", OUT)


if __name__ == "__main__":
    main()
