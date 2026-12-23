#!/usr/bin/env python3
"""Write regular.ttf and bold.ttf, the glyphs that the share images draw, from the Noto Sans CJK collections.

subset.py <NotoSansCJK-Regular.ttc> <NotoSansCJK-Bold.ttc>      needs fontTools
"""

import sys
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

JAPANESE = 0
LATIN = (*range(0x20, 0x7F), *range(0xA1, 0x100), 0x152, 0x153, 0x2019)
KANA = (*range(0x3001, 0x3003), *range(0x300C, 0x3010), *range(0x3041, 0x3097), *range(0x30A1, 0x30FD))
KANJI = "作公告器報式弱性数曲検楽脆証読逆関非音"
ERROR_PER_EM = 0.001
COPYRIGHT, FAMILY, LICENSE, LICENSE_URL = 0, 1, 13, 14


def outline(glyphs, name, tolerance):
    pen = TTGlyphPen(None)
    glyphs[name].draw(Cu2QuPen(pen, tolerance, reverse_direction=True))
    return pen.glyph()


def subset(collection, target):
    source = TTFont(collection, fontNumber=JAPANESE)
    known, glyphs, units = source.getBestCmap(), source.getGlyphSet(), source["head"].unitsPerEm
    drawn = {code: known[code] for code in sorted({*LATIN, *KANA, *map(ord, KANJI)}) if code in known}
    order = [".notdef", *dict.fromkeys(drawn.values())]
    names = {record: source["name"].getDebugName(record) for record in (COPYRIGHT, FAMILY, LICENSE, LICENSE_URL)}
    font = FontBuilder(units, isTTF=True)
    font.setupGlyphOrder(order)
    font.setupCharacterMap(drawn)
    font.setupGlyf({name: outline(glyphs, name, units * ERROR_PER_EM) for name in order})
    font.setupHorizontalMetrics({name: (source["hmtx"][name][0], font.font["glyf"][name].xMin if font.font["glyf"][name].numberOfContours else 0) for name in order})
    font.setupHorizontalHeader(ascent=source["hhea"].ascent, descent=source["hhea"].descent)
    font.setupNameTable({"copyright": names[COPYRIGHT], "familyName": names[FAMILY], "styleName": target.stem.title(),
                         "licenseDescription": names[LICENSE], "licenseInfoURL": names[LICENSE_URL]})
    font.setupOS2()
    font.setupPost(keepGlyphNames=False)
    font.font["head"].created = font.font["head"].modified = source["head"].modified
    font.font.recalcTimestamp = False
    font.save(target)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    for collection, name in zip(sys.argv[1:], ("regular.ttf", "bold.ttf")):
        subset(collection, Path(__file__).with_name(name))
