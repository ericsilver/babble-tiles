"""Logo and page-design concepts from the Gemini image model.

  python tools/gen_design.py [job ...]      (no arguments = every job)

The key is read from the GEMINI_API_KEY environment variable and is never written anywhere.
Outputs go to design/<job>.png. Reference screenshots in design/ref/ are Steam store screenshots
of Towers of Babble (Everybody House Games), used only to describe the layout to the model.
Prompts carry the site name and nothing personal.
"""
import base64
import json
import os
import sys
import threading
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "design")
MODEL = os.environ.get("GEMINI_IMAGE_MODEL", "gemini-3-pro-image")

PALETTE = ("Palette: deep navy #10182b, slate blue #46597f, pale blue-grey #dfe6ee, warm cream #f1e4c0 for letter tiles, "
           "and one strong orange #f5821f for headline lettering. ")

LOGO_TILES = (
    "Logo design for a website named BABBLE RACK, shown on a flat deep navy background. "
    "Top line: the word BABBLE spelled with six square cream-colored wooden letter tiles in a row, each tile holding one bold dark capital letter "
    "and a tiny point number in its lower right corner, like tiles from a word board game, sitting on a thin pale rack. "
    "Second line: the word RACK in very heavy orange sans-serif capitals drawn as solid three-dimensional block letters with a darker orange "
    "extruded side, the way chunky toy letters cast depth to the lower right. "
    "Below, in small widely spaced pale capitals: UNOFFICIAL WORD FINDER FOR TOWERS OF BABBLE. "
    "Flat vector illustration, crisp edges, no gradients, no photographic texture, centered, generous margins. "
    + PALETTE + "Spell every word exactly as given. No other text.")

LOGO_TOWER = (
    "Logo design for a website named BABBLE RACK, shown on a flat warm cream background. "
    "Left: a simple emblem of a small round stone tower built from stacked square letter tiles; the visible tiles read R, A, C, K from top to bottom, "
    "one letter per tile, drawn in dark navy line work in the style of an old engraved book illustration with fine parallel hatching. "
    "Right of the emblem: the words BABBLE RACK in very heavy orange sans-serif capitals with a short dark navy drop shadow to the lower right. "
    "Under the words, in small navy capitals: UNOFFICIAL WORD FINDER FOR TOWERS OF BABBLE. "
    "Horizontal lockup, crisp vector feel, two colors plus cream, generous margins. "
    + PALETTE + "Spell every word exactly as given. No other text.")

ICON = (
    "App icon, square with rounded corners, deep navy background. In the center a single large chunky capital letter B drawn as a solid "
    "three-dimensional orange block letter with a darker orange extruded side to the lower right, standing on a short row of three small cream "
    "letter tiles. Flat vector illustration, bold and simple enough to read at 32 pixels, no gradients, no other text. " + PALETTE)

MOCK_RACK = (
    "User interface design mockup for a desktop web page, 16:9, rendered flat and straight-on like a real screenshot. The page is BABBLE RACK, an unofficial "
    "fan-made word finder for the game in the reference screenshots. Mirror the game's own interface so players recognize it at once, but make it a tool page, "
    "not a game map.\n"
    "Top strip, navy: at left the site name BABBLE RACK in heavy orange block capitals, then a small pale label 'Unofficial word finder for Towers of Babble', "
    "at right two tabs: RACK FINDER (active) and LOADOUT PLANNER.\n"
    "Upper left block, styled like the game's level header: a level name field showing CENSORABLE in orange capitals, under it 'Difficulty: Very Hard' and a "
    "'Level Mods:' list with two short bullet lines, for example 'Only words 5+ letters allowed' and 'Words must use the same letter twice'.\n"
    "Center band, light grey like the game's bottom HUD: a row of pill buttons (SHUFFLE, ALPHABETIZE, CLEAR) above a letter rack of twelve cream square tiles, "
    "each with a bold dark capital letter and a tiny point number, followed by several empty grey slots.\n"
    "Below the rack: a row of filter chips: TOWER, HARVESTER, MODIFIER, WOOD, ORE, CRYSTAL, then smaller stat chips: DAMAGE, RANGE, SPLASH, SLOW, POISON, HEAL AURA.\n"
    "Main area: results in three columns headed TOWERS, HARVESTERS, MODIFIERS. Each result is a compact card: at left a chunky three-dimensional block letter "
    "(the word's first letter) in the building's color, then the word in bold capitals, and a short line of stats such as 'DMG 12.9  HP 188  ARMOR 5.9' with small "
    "colored tags like 'BURN AURA 3.5'. About eight cards per column.\n"
    "Right rail: a white panel like the game's dialogs with a pale header band reading 'Word details' and dark slate-blue rounded buttons.\n"
    "Typography: clean geometric sans-serif, small capitals for labels. " + PALETTE +
    "Crisp, flat, precise, realistic product UI. All text legible and spelled exactly as given.")

MOCK_LOADOUT = (
    "User interface design mockup for a desktop web page, 16:9, rendered flat and straight-on like a real screenshot. The page is the LOADOUT PLANNER of BABBLE RACK, "
    "an unofficial fan-made tool for the game in the reference screenshots. Mirror the game's dark 'Level Preview' screen: a deep navy page, a pale panel at the "
    "left, large orange block-capital headings, pale blue sub-headings.\n"
    "Top strip: site name BABBLE RACK in heavy orange block capitals, the label 'Unofficial word finder for Towers of Babble', and two tabs: RACK FINDER and "
    "LOADOUT PLANNER (active).\n"
    "Left panel, pale grey-blue, titled 'All Buildings': a search box, a row of chips (Tower, Harvester, Wood, Ore, Crystal, Damage), then a row of eight "
    "difficulty chips labelled NORMAL, INTERMEDIATE, ADVANCED, HARD, VERY HARD, NIGHTMARE, ABYSSAL, VOID with the first four highlighted, and a long list of "
    "words in small capitals with a tiny difficulty label beside each.\n"
    "Center: a big orange heading with a word, for example HYPEREFFICIENCY, a pale blue sub-heading 'Building Preview', lines of stats (HP, ARMOR, DMG, ATK SPD, "
    "RANGE), a large chunky three-dimensional orange block letter H, and a small box titled 'To unlock: clear this level' listing 'Difficulty: Void' and three "
    "short level-mod lines with orange bullets.\n"
    "Bottom: a 'Loadout' row of five slots, each a three-dimensional colored block letter above an outlined box with a word in it, and two buttons: an outlined "
    "one reading CLEAR and a filled pale-blue one reading COPY LOADOUT.\n"
    "Typography: clean geometric sans-serif. " + PALETTE + "Crisp, flat, precise, realistic product UI. All text legible and spelled exactly as given.")

MOCK_MOBILE = (
    "User interface design mockup for a phone web page, 9:16, rendered flat and straight-on like a real screenshot. The page is BABBLE RACK, an unofficial fan-made "
    "word finder for the game in the reference screenshot, laid out for a narrow screen. Navy top bar with the site name BABBLE RACK in heavy orange block capitals "
    "and two tabs, RACK and LOADOUT. Under it a light grey band holding a letter rack of nine cream square tiles (bold dark capital letters, tiny point numbers) "
    "that wraps to two rows, with small pill buttons SHUFFLE and CLEAR. Then a horizontally scrolling row of filter chips: TOWER, HARVESTER, MODIFIER, WOOD, ORE. "
    "Then a single-column list of result cards; each card has a chunky three-dimensional block letter at left, the word in bold capitals, and a line of stats "
    "with small colored tags. A pale bar at the bottom reads 'Unofficial fan tool. Not affiliated with Everybody House Games.' "
    "Typography: clean geometric sans-serif. " + PALETTE + "Crisp, flat, precise, realistic product UI. All text legible and spelled exactly as given.")

# name: (prompt, reference images, aspect ratio, size)
JOBS = {
    "logo_tiles_1": (LOGO_TILES, [], "1:1", "2K"),
    "logo_tiles_2": (LOGO_TILES, [], "16:9", "2K"),
    "logo_tower_1": (LOGO_TOWER, [], "16:9", "2K"),
    "logo_tower_2": (LOGO_TOWER, [], "16:9", "2K"),
    "icon_1": (ICON, [], "1:1", "1K"),
    "icon_2": (ICON, [], "1:1", "1K"),
    "mock_rack_1": (MOCK_RACK, ["ref/ss0.jpg", "ref/ss6.jpg"], "16:9", "2K"),
    "mock_rack_2": (MOCK_RACK, ["ref/ss5.jpg", "ref/ss6.jpg"], "16:9", "2K"),
    "mock_loadout_1": (MOCK_LOADOUT, ["ref/ss6.jpg"], "16:9", "2K"),
    "mock_mobile_1": (MOCK_MOBILE, ["ref/ss5.jpg"], "9:16", "2K"),
}


def call(name):
    text, refs, ratio, size = JOBS[name]
    parts = []
    for f in refs:
        data = base64.b64encode(open(os.path.join(OUT, f), "rb").read()).decode()
        parts.append({"inlineData": {"mimeType": "image/jpeg", "data": data}})
    parts.append({"text": text})
    body = {"contents": [{"parts": parts}],
            "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": ratio, "imageSize": size}}}
    req = urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent",
                                 data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "x-goog-api-key": os.environ["GEMINI_API_KEY"]})
    try:
        with urllib.request.urlopen(req, timeout=500) as r:
            d = json.load(r)
    except urllib.error.HTTPError as e:
        print(name, "HTTP", e.code, e.read()[:300].decode("utf-8", "replace"), flush=True)
        return
    except Exception as e:
        print(name, "failed:", type(e).__name__, str(e)[:200], flush=True)
        return
    for cand in d.get("candidates", []):
        for part in cand.get("content", {}).get("parts", []):
            blob = part.get("inlineData") or part.get("inline_data")
            if blob:
                ext = "png" if "png" in (blob.get("mimeType") or blob.get("mime_type") or "") else "jpg"
                path = os.path.join(OUT, f"{name}.{ext}")
                open(path, "wb").write(base64.b64decode(blob["data"]))
                print(name, "saved", os.path.getsize(path), "bytes", flush=True)
                return
    print(name, "no image:", json.dumps(d)[:300], flush=True)


if __name__ == "__main__":
    if not os.environ.get("GEMINI_API_KEY"):
        sys.exit("GEMINI_API_KEY is not set")
    which = [a for a in sys.argv[1:] if a in JOBS] or list(JOBS)
    threads = [threading.Thread(target=call, args=(n,)) for n in which]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
