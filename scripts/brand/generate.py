"""Draws the brand mark, the wordmarks and every icon file. Run: python3 scripts/brand/generate.py

Needs google-chrome and Pillow. lettering.json holds the letters traced from
assets/namko-concepts.png, without the final "o" that the orange replaces.
"""
import json
import re
import subprocess
import tempfile
from math import asin, atan2, cos, hypot, pi, sin
from pathlib import Path

from PIL import Image

HERE = Path(__file__).parent
ROOT = HERE.parents[1]
ORANGE, GREEN, CREAM = "#F47A0B", "#14573B", "#FFF8EA"
BODY = "M221 142C273 142 309 179 309 230C309 298 252 357 191 357C139 357 101 321 101 267C101 204 155 142 221 142Z"
LEAF = "M197 153C197 118 212 88 246 76C268 68 292 74 316 58C314 96 292 128 252 134C226 138 212 140 206 155Q203 161 199 160Q197 159 197 153Z"
CENTRE = (205, 249.5)


def outline():
    """Points along the skin, so everything inside can repeat its not-quite-round shape."""
    n = [float(x) for x in re.findall(r"[\d.]+", BODY)]
    p, points = list(zip(n[::2], n[1::2])), []
    for i in range(0, len(p) - 1, 3):
        for k in range(60):
            t = k / 60
            w = ((1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3)
            points.append(tuple(sum(w[j] * p[i + j][axis] for j in range(4)) for axis in (0, 1)))
    return sorted((atan2(y - CENTRE[1], x - CENTRE[0]), hypot(x - CENTRE[0], y - CENTRE[1])) for x, y in points)


SKIN = outline()


def at(angle, share):
    """The point at a share of the way from the centre to the skin."""
    angle = (angle + pi) % (2 * pi) - pi
    after = next((i for i, (a, _) in enumerate(SKIN) if a >= angle), 0)
    (a0, r0), (a1, r1) = SKIN[after - 1], SKIN[after]
    r = share * (r0 + (r1 - r0) * ((angle - a0) % (2 * pi)) / ((a1 - a0) % (2 * pi)))
    return CENTRE[0] + r * cos(angle), CENTRE[1] + r * sin(angle)


def curve(p, closed=False):
    """A smooth line through points, without the leading move."""
    n, d = len(p), ""
    get = (lambda i: p[i % n]) if closed else (lambda i: p[max(0, min(n - 1, i))])
    for i in range(n if closed else n - 1):
        a, b, c, e = (get(i + k) for k in (-1, 0, 1, 2))
        d += "C" + " ".join(f"{b[j] + (c[j] - a[j]) / 6:.1f}" for j in (0, 1)) + " "
        d += " ".join(f"{c[j] - (e[j] - b[j]) / 6:.1f}" for j in (0, 1)) + f" {c[0]:.1f} {c[1]:.1f}"
    return d


def xy(p):
    return f"{p[0]:.1f} {p[1]:.1f}"


def segment(a0, a1, gap, tip, outer, corner):
    """One segment: straight sides, soft corners and an outer edge parallel to the skin."""
    turn = lambda r: asin(gap / r)
    low, high = tip + .13, outer - corner
    left, right = (lambda r: at(a0 + turn(r), r)), (lambda r: at(a1 - turn(r), r))
    b0, b1 = a0 + turn(outer) + corner, a1 - turn(outer) - corner
    edge = [at(b0 + (b1 - b0) * k / 6, outer) for k in range(7)]
    point = at((a0 + a1) / 2, tip)
    return (f"M{xy(left(low))}L{xy(left(high))}Q{xy(left(outer))} {xy(edge[0])}{curve(edge)}"
            f"Q{xy(right(outer))} {xy(right(high))}L{xy(right(low))}Q{xy(point)} {xy(left(low))}Z")


def fruit(small=False):
    """The cut orange. Small sizes get fewer segments and wider gaps."""
    shares = [1.1, .9, 1.06, .94, 1.0] if small else [1.12, .88, 1.05, .92, 1.12, .95, 1.0]
    gap, tip, outer, corner, pith = (.055, .1, .75, .14, .83) if small else (.036, .1, .795, .12, .86)
    a, d = -1.32, ""
    for share in shares:
        end = a + share * 2 * pi / sum(shares)
        d += segment(a, end, gap, tip, outer, corner)
        a = end
    ring = [at(k * pi / 12, pith) for k in range(24)]
    return f"{BODY}M{xy(ring[0])}{curve(ring, True)}Z{d}"


def move(path, x, y, scale):
    """Shifts and scales a path of absolute coordinate pairs."""
    return re.sub(r"(-?[\d.]+) (-?[\d.]+)",
                  lambda m: f"{float(m[1]) * scale + x:.1f} {float(m[2]) * scale + y:.1f}", path)


def letters(path):
    """Potrace output (relative, upward y, tenfold) as absolute paths in wordmark units."""
    out, x, y, start = "", 0, 0, (0, 0)
    place = lambda px, py: f"{(px - 90) / 10:.1f} {(1400 - py) / 10:.1f}"
    for command, numbers in re.findall(r"([MmclzZ])([^MmclzZ]*)", path):
        n = [float(v) for v in re.findall(r"-?\d+(?:\.\d+)?", numbers)]
        pairs = list(zip(n[::2], n[1::2]))
        if command in "Mm":
            x, y = pairs[0] if command == "M" else (x + pairs[0][0], y + pairs[0][1])
            start = (x, y)
            out += "M" + place(x, y)
            pairs, command = pairs[1:], "l"
        if command in "zZ":
            out, (x, y) = out + "Z", start
        elif command == "l":
            for dx, dy in pairs:
                x, y = x + dx, y + dy
                out += "L" + place(x, y)
        else:
            for i in range(0, len(pairs), 3):
                out += "C" + " ".join(place(x + dx, y + dy) for dx, dy in pairs[i:i + 3])
                x, y = x + pairs[i + 2][0], y + pairs[i + 2][1]
    return out


def wordmark(lang):
    source = json.loads((HERE / "lettering.json").read_text())[lang]
    x, y = (source["fruit"][0] - 90) / 10, (source["fruit"][1] - 40) / 10
    spot = (x - CENTRE[0] * .327, y - CENTRE[1] * .327, .327)
    return "".join(map(letters, source["paths"])) + move(fruit(True), *spot), move(LEAF, *spot)


def mark(scale, small=False, mono=False):
    paint = f'<path fill="{ORANGE}" fill-rule="evenodd" d="{fruit(small)}"/><path fill="{GREEN}" d="{LEAF}"/>'
    if mono:  # One colour: a gap keeps the leaf apart from the fruit.
        paint = (f'<mask id="gap"><path fill="#fff" d="M0 0H420V420H0Z"/><path stroke="#000" stroke-width="14" d="{LEAF}"/></mask>'
                 f'<path fill-rule="evenodd" mask="url(#gap)" d="{fruit(small)}"/><path d="{LEAF}"/>')
    return f'<g transform="translate(210 210) scale({scale}) translate(-210 -207.5)">{paint}</g>'


TILE = f'<rect x="2" y="2" width="416" height="416" rx="96" fill="{CREAM}" stroke="#C9BAA9" stroke-width="4"/>'
FULL = f'<path fill="{CREAM}" d="M0 0H420V420H0Z"/>'
ICONS = {  # file: size, backdrop, mark; launchers crop the maskable and adaptive ones
    "icon": (1024, FULL, mark(1)),
    "adaptive-icon": (1024, "", mark(.7)),
    "monochrome-icon": (1024, "", mark(.7, mono=True)),
    "apple-touch-icon": (180, FULL, mark(1)),
    "icon-192": (192, TILE, mark(1.08)),
    "icon-512": (512, TILE, mark(1.08)),
    "icon-maskable-192": (192, FULL, mark(.85)),
    "icon-maskable-512": (512, FULL, mark(.85)),
    "favicon": (48, TILE, mark(1.08, small=True)),
}


def svg(body, size=420):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 420" width="{size}" height="{size}" role="img" aria-labelledby="title">\n  <title id="title">Namko</title>\n  {body}\n</svg>\n'


def render(name, size, backdrop, body):
    with tempfile.TemporaryDirectory() as folder:
        page, shot = Path(folder, "page.html"), Path(folder, "shot.png")
        page.write_text(f"<style>body{{margin:0}}svg{{display:block}}</style>{svg(backdrop + body, 1024)}")
        subprocess.run(["google-chrome", "--headless=new", f"--user-data-dir={folder}/profile", "--window-size=1024,1024",
                        "--default-background-color=00000000", f"--screenshot={shot}", f"file://{page}"],
                       check=True, capture_output=True)
        image = Image.open(shot).convert("RGB" if backdrop == FULL else "RGBA")
        image.resize((size, size), Image.LANCZOS).save(ROOT / f"apps/mobile/assets/{name}.png", optimize=True)


if __name__ == "__main__":
    # The SVG doubles as the browser tab icon, so it uses the small-size drawing.
    (ROOT / "assets/namko.svg").write_text(svg(TILE + "\n  " + mark(1.08, small=True)))
    marks = {lang: dict(zip(("orange", "leaf"), wordmark(lang))) for lang in ("cs", "uk")}
    (ROOT / "packages/core/src/wordmark.ts").write_text(
        "// Generated by scripts/brand/generate.py.\n"
        "/** Wordmark outlines per locale. The orange path needs the evenodd fill rule. */\n"
        "export const wordmark = {\n  viewBox: \"0 0 405 134\",\n"
        + "".join(f'  {lang}: {{\n    orange:\n      "{m["orange"]}",\n    leaf: "{m["leaf"]}",\n  }},\n' for lang, m in marks.items())
        + "} as const;\n")
    for name, spec in ICONS.items():
        render(name, *spec)
