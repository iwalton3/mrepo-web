#!/usr/bin/env python3
"""Builds the two display fonts the themes use, from one 5x7 bitmap alphabet.

    python3 fonts/gen-fonts.py        (needs fontTools; only when the glyphs change)

dot.woff    "mrepo Dot"    monospaced, one round dot per pixel: LCD and fluorescent readouts
pixel.woff  "mrepo Pixel"  proportional, solid pixels: handheld-screen text

Sizes that land on whole pixels are multiples of 8px. Dots need 3px each to read as dots, so below
24px use the solid one; its digits are all one width, for clocks. Characters outside the table (Japanese,
Cyrillic...) come from the next font in the stack.
"""
import pathlib
import unicodedata
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

# Five columns per glyph, bit 0 = top row, bit 7 = the one descender row
ROWS = """
! 00005F0000|" 0007000700|# 147F147F14|$ 242A7F2A12|% 2313086462|& 3649562050|' 0000070000
( 001C224100|) 0041221C00|* 2A1C7F1C2A|+ 08083E0808|, 0080600000|- 0808080808|. 0060600000|/ 2010080402
0 3E5149453E|1 00427F4000|2 7249494946|3 2141494D33|4 1814127F10|5 2745454539|6 3C4A494931|7 4121110907
8 3649494936|9 464949291E|: 0036360000|; 0080760000|< 0814224100|= 1414141414|> 0041221408|? 0201590906
@ 3E415D594E|A 7C1211127C|B 7F49494936|C 3E41414122|D 7F4141413E|E 7F49494941|F 7F09090901|G 3E41415173
H 7F0808087F|I 00417F4100|J 2040413F01|K 7F08142241|L 7F40404040|M 7F020C027F|N 7F0408107F|O 3E4141413E
P 7F09090906|Q 3E4151215E|R 7F09192946|S 2649494932|T 01017F0101|U 3F4040403F|V 1F2040201F|W 3F4038403F
X 6314081463|Y 0304780403|Z 6151494543|[ 007F414100|\\ 0204081020|] 0041417F00|^ 0402010204|_ 4040404040
` 0001020400|a 2054545478|b 7F48444438|c 3844444428|d 384444487F|e 3854545418|f 087E090102|g 18A4A4A47C
h 7F08040478|i 00447D4000|j 4080847D00|k 7F10284400|l 00417F4000|m 7C04180478|n 7C08040478|o 3844444438
p FC24242418|q 18242424FC|r 7C08040408|s 4854545424|t 043F444020|u 3C4040207C|v 1C2040201C|w 3C4030403C
x 4428102844|y 1CA0A0A07C|z 4464544C44|{ 0008364100|} 0041360800|~ 0804081008
"""
GLYPHS = {}
for cell in ROWS.replace('\n', '|').split('|'):
    if cell:
        ch, hexes = cell[0], cell[2:]
        GLYPHS[ch] = [int(hexes[i:i + 2], 16) for i in range(0, 10, 2)]
GLYPHS['|'] = [0, 0, 0x7F, 0, 0]
GLYPHS[' '] = [0] * 5
for alias, base in {'\u2019': "'", '\u2018': "'", '\u201c': '"', '\u201d': '"', '\u2013': '-', '\u2014': '-'}.items():
    GLYPHS[alias] = GLYPHS[base]
GLYPHS['\u2022'] = GLYPHS['\u00b7'] = [0, 0x18, 0x18, 0, 0]
GLYPHS['\u2026'] = [0x40, 0, 0x40, 0, 0x40]
GLYPHS['\u00d7'] = [0x22, 0x14, 0x08, 0x14, 0x22]
GLYPHS['\u00df'] = [0x7E, 0x01, 0x49, 0x4E, 0x30]
GLYPHS['\u00e6'] = [0x24, 0x54, 0x38, 0x54, 0x58]
GLYPHS['\u00f8'] = [0x78, 0x64, 0x54, 0x4C, 0x3C]

# Accents, as (column, rows above the letter: 1 = touching gap, 2 = higher)
MARKS = {
    '\u0300': [(1, 2), (2, 1)], '\u0301': [(3, 2), (2, 1)], '\u0302': [(1, 1), (2, 2), (3, 1)],
    '\u0303': [(0, 1), (1, 2), (2, 1), (3, 2)], '\u0304': [(1, 1), (2, 1), (3, 1)],
    '\u0308': [(1, 1), (3, 1)], '\u030a': [(2, 2), (1, 1), (3, 1)], '\u030c': [(1, 2), (2, 1), (3, 2)],
}


def pixels(ch):
    """Set of (column, row) with row 0 on the baseline, or None."""
    if ch in GLYPHS:
        return {(c, 6 - r) for c, bits in enumerate(GLYPHS[ch]) for r in range(8) if bits >> r & 1}
    parts = unicodedata.normalize('NFD', ch)
    if len(parts) != 2 or parts[0] not in GLYPHS:
        return None
    base = pixels(parts[0])
    if parts[1] == '\u0327':
        return base | {(2, -1), (1, -2)}
    if parts[1] not in MARKS:
        return None
    if parts[0] == 'i':
        base = {p for p in base if p[1] < 5}
    top = max(r for _, r in base) + 1
    return base | {(c, top + h) for c, h in MARKS[parts[1]]}


UNIT = 128  # one pixel; em = 8 pixels


def dot(pen, x, y, r):
    k = r * 0.5
    pts = [(x - k, y + r), (x + k, y + r), (x + r, y + k), (x + r, y - k),
           (x + k, y - r), (x - k, y - r), (x - r, y - k), (x - r, y + k)]
    pen.moveTo(tuple(map(round, pts[0])))
    for p in pts[1:]:
        pen.lineTo(tuple(map(round, p)))
    pen.closePath()


def solid(pen, px):
    """The outline around a set of pixels. One box per pixel would show hairline seams at sizes
    where a pixel is not a whole number of screen pixels."""
    edges = {}
    for c, r in px:
        for a, b, beyond in (((c, r), (c, r + 1), (c - 1, r)), ((c, r + 1), (c + 1, r + 1), (c, r + 1)),
                             ((c + 1, r + 1), (c + 1, r), (c + 1, r)), ((c + 1, r), (c, r), (c, r - 1))):
            if beyond not in px:
                edges.setdefault(a, []).append(b)
    while edges:
        start = at = min(edges)
        loop, way = [], None
        while True:
            # Where two pixels only touch at a corner, turn right: keeps them separate outlines
            ways = edges[at]
            nxt = next((b for b in ways if way and (b[0] - at[0], b[1] - at[1]) == (way[1], -way[0])), ways[0])
            ways.remove(nxt)
            if not ways:
                del edges[at]
            step = (nxt[0] - at[0], nxt[1] - at[1])
            if step != way:
                loop.append(at)
            at, way = nxt, step
            if at == start:
                break
        pen.moveTo((loop[0][0] * UNIT, loop[0][1] * UNIT))
        for x, y in loop[1:]:
            pen.lineTo((x * UNIT, y * UNIT))
        pen.closePath()


def build(family, out, mono):
    chars = {ch: pixels(ch) for ch in map(chr, [*range(0x20, 0x7F), *range(0xA1, 0x17F), *map(ord, GLYPHS)])}
    chars = {ch: px for ch, px in chars.items() if px is not None}
    order, cmap, glyphs, metrics = ['.notdef'], {}, {'.notdef': TTGlyphPen(None).glyph()}, {'.notdef': (6 * UNIT, 0)}
    for ch, px in sorted(chars.items()):
        name = f'uni{ord(ch):04X}'
        left = min((c for c, _ in px), default=0)
        tabular = mono or ch.isdigit()
        width = 6 if tabular else (max(c for c, _ in px) - left + 2 if px else 4)
        if not tabular:
            px = {(c - left, r) for c, r in px}
        pen = TTGlyphPen(None)
        if mono:
            for c, r in sorted(px):
                dot(pen, (c + 0.5) * UNIT, (r + 0.5) * UNIT, UNIT * 0.45)
        else:
            solid(pen, px)
        order.append(name)
        cmap[ord(ch)] = name
        glyphs[name] = pen.glyph()
        metrics[name] = (width * UNIT, round(min((c for c, _ in px), default=0) * UNIT))
    fb = FontBuilder(8 * UNIT, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=8 * UNIT, descent=-2 * UNIT)
    fb.setupNameTable({'familyName': family, 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=8 * UNIT, sTypoDescender=-2 * UNIT, usWinAscent=9 * UNIT, usWinDescent=2 * UNIT)
    fb.setupPost()
    fb.font.flavor = 'woff'
    fb.save(out)
    print(out.name, out.stat().st_size, 'bytes,', len(chars), 'characters')


here = pathlib.Path(__file__).parent
build('mrepo Dot', here / 'dot.woff', mono=True)
build('mrepo Pixel', here / 'pixel.woff', mono=False)
