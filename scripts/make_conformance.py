#!/usr/bin/env python3
"""Generate the importer fixtures (fixtures/*.svg) and their facts files
(conformance/*.json).

    python3 scripts/make_conformance.py            write the files
    python3 scripts/make_conformance.py --check    compare, exit 1 on any difference
    python3 scripts/make_conformance.py --out DIR  use DIR instead of the repo root

Standard library only. The output is deterministic: no timestamps, fixed
number formatting, fixed key order.
"""

import argparse
import json
import sys
from pathlib import Path

NS_KNS = "https://makyrie.com/ns/kinusaiga/1"
NS_XLINK = "http://www.w3.org/1999/xlink"

# Solid black, 0.3 mm, no fill: how the format draws a cut line.
CUT = ' stroke="#000" stroke-width="0.3" fill="none"'


def num(value):
    text = f"{round(value, 6):.6f}".rstrip("0").rstrip(".")
    return "0" if text in ("", "-0") else text


def line(x1, y1, x2, y2, extra=""):
    return f'<line{extra} x1="{num(x1)}" y1="{num(y1)}" x2="{num(x2)}" y2="{num(y2)}"/>'


def circle(cx, cy, r, extra=""):
    return f'<circle{extra} cx="{num(cx)}" cy="{num(cy)}" r="{num(r)}"/>'


def rect(x, y, w, h, extra=""):
    return f'<rect{extra} x="{num(x)}" y="{num(y)}" width="{num(w)}" height="{num(h)}"/>'


def text(x, y, size, extra, content):
    return f'<text{extra} x="{num(x)}" y="{num(y)}" font-size="{num(size)}">{content}</text>'


def group(attrs, children):
    return [f"<g{attrs}>"] + ["  " + child for child in children] + ["</g>"]


def svg_doc(width, height, view_w, view_h, body, namespaces=()):
    head = ['<?xml version="1.0" encoding="UTF-8"?>', '<svg xmlns="http://www.w3.org/2000/svg"']
    for prefix, uri in namespaces:
        head.append(f'     xmlns:{prefix}="{uri}"')
    head.append(
        f'     width="{width}" height="{height}" viewBox="0 0 {num(view_w)} {num(view_h)}">'
    )
    return "\n".join(head + ["  " + row for row in body] + ["</svg>"]) + "\n"


def mm_doc(size, body, namespaces=()):
    return svg_doc(f"{num(size)}mm", f"{num(size)}mm", size, size, body, namespaces)


def facts(board, source, regions, junctions, dangling, ignored=(), warnings=None, stroke=None):
    record = {
        "physicalSize": True,
        "board": {"x": board[0], "y": board[1], "width": board[2], "height": board[3]},
        "boardSource": source,
        "regions": regions,
        "junctions": {str(k): junctions[k] for k in sorted(junctions)},
        "danglingEnds": dangling,
        "ignored": sorted(
            ({"id": i, "reason": r} for i, r in ignored), key=lambda e: (e["id"], e["reason"])
        ),
    }
    if warnings is not None:
        record["metadataWarnings"] = sorted(warnings)
    if stroke is not None:
        record["strokeWidthMm"] = stroke
    return record


def refused(reason):
    return {"physicalSize": False, "refused": reason}


# Four squares: two full-length lines crossing at the middle of a 120 mm board.
FOUR_SQUARES = (
    line(60, 0, 60, 120),
    line(0, 60, 120, 60),
)
FOUR_SQUARES_BOARD = (0, 0, 120, 120)
# Four 3-line junctions where the lines meet the board edge, one 4-line crossing.
FOUR_SQUARES_JUNCTIONS = {3: 4, 4: 1}


def four_squares_doc(width, height, view_w, view_h):
    return svg_doc(width, height, view_w, view_h, group(CUT, list(FOUR_SQUARES)))


def enriched_doc(metadata_lines):
    body = ["<metadata>"] + ["  " + row for row in metadata_lines] + ["</metadata>"]
    body += group(CUT, list(FOUR_SQUARES))
    return mm_doc(120, body, [("kns", NS_KNS)])


def build_cases():
    cases = []

    # Two long lines that cross, tilted a little so the crossing is not axis aligned.
    # Working: V = 4 corners + 4 board-edge ends + 1 crossing = 9, E = 8 board + 4 = 12,
    # C = 1, bounded faces = E - V + C = 4.
    cases.append((
        "crossing-lines",
        mm_doc(120, group(CUT, [line(50, 0, 70, 120), line(0, 50, 120, 70)])),
        facts(FOUR_SQUARES_BOARD, "canvas", 4, {3: 4, 4: 1}, 0),
    ))

    # One line ends on another. V = 4 + 3 board-edge ends + 1 T = 8, E = 7 board + 3 = 10,
    # bounded = 10 - 8 + 1 = 3.
    cases.append((
        "t-junction",
        mm_doc(120, group(CUT, [line(60, 0, 60, 120), line(0, 60, 60, 60)])),
        facts(FOUR_SQUARES_BOARD, "canvas", 3, {3: 4}, 0),
    ))

    # The same line drawn three times: exactly, and 0.03 mm to the side.
    # After merging it is one line: V = 4 + 2 = 6, E = 6 board + 1 = 7, bounded = 2.
    cases.append((
        "duplicate-lines",
        mm_doc(120, group(CUT, [
            line(60, 0, 60, 120, ' id="first-copy"'),
            line(60, 0, 60, 120, ' id="exact-copy"'),
            line(60.03, 0, 60.03, 120, ' id="offset-copy"'),
        ])),
        facts(FOUR_SQUARES_BOARD, "canvas", 2, {3: 2}, 0),
    ))

    # Two lines whose endpoints are 0.05 mm apart: merged into one line across the board.
    # V = 4 + 2 board-edge ends + 1 merged point = 7, E = 6 board + 2 = 8, bounded = 2.
    cases.append((
        "near-miss-merge",
        mm_doc(120, group(CUT, [line(0, 60, 60, 60), line(60.05, 60, 120, 60)])),
        facts(FOUR_SQUARES_BOARD, "canvas", 2, {3: 2}, 0),
    ))

    # The same two lines, 1 mm apart: not merged. Each line ends in the open.
    # V = 4 + 2 board-edge ends + 2 loose ends = 8, E = 6 board + 2 = 8, bounded = 1.
    cases.append((
        "near-miss-open",
        mm_doc(120, group(CUT, [line(0, 60, 60, 60), line(61, 60, 120, 60)])),
        facts(FOUR_SQUARES_BOARD, "canvas", 1, {3: 2}, 2),
    ))

    # Nested transforms: translate(10,10) then scale(2); stroke-width 0.15 resolves to 0.3 mm.
    # Inner x = 25 is outer 10 + 2 * 25 = 60; inner y -5 and 55 are outer 0 and 120.
    inner = group(' transform="scale(2)" stroke="#000" stroke-width="0.15" fill="none"', [
        line(25, -5, 25, 55),
        line(-5, 25, 55, 25),
    ])
    cases.append((
        "nested-transforms",
        mm_doc(120, group(' transform="translate(10,10)"', inner)),
        facts(FOUR_SQUARES_BOARD, "canvas", 4, FOUR_SQUARES_JUNCTIONS, 0, stroke=0.3),
    ))

    # Illustrator-style classes. The .st3 class is only defined with a :hover selector, which a reader ignores,
    # so the element that uses it is left without a stroke.
    style = [
        "<defs>",
        '  <style type="text/css">',
        "    .st0{fill:none;stroke:#000000;stroke-width:.3;stroke-miterlimit:10;}",
        "    .st1{fill:none;stroke:#808080;stroke-width:.3;}",
        "    .st2{fill:none;stroke:#111;stroke-width:.3;}",
        "    .st3:hover{fill:none;stroke:#000000;stroke-width:.3;}",
        "  </style>",
        "</defs>",
    ]
    cases.append((
        "style-classes",
        mm_doc(120, style + [
            line(60, 0, 60, 120, ' id="cut-vertical" class="st0"'),
            line(0, 60, 120, 60, ' id="cut-horizontal" class="st2"'),
            line(0, 100, 120, 100, ' id="guide-grey" class="st1"'),
            line(90, 0, 90, 120, ' id="hover-only" class="st3"'),
        ]),
        facts(
            FOUR_SQUARES_BOARD, "canvas", 4, FOUR_SQUARES_JUNCTIONS, 0,
            ignored=[("guide-grey", "not-black"), ("hover-only", "unsupported-selector")],
        ),
    ))

    defs = [
        "<defs>",
        '  <g id="bar-vertical">',
        '    <line x1="0" y1="0" x2="0" y2="120"/>',
        "  </g>",
        '  <symbol id="bar-horizontal">',
        '    <line x1="0" y1="60" x2="120" y2="60"/>',
        "  </symbol>",
        "</defs>",
    ]
    uses = group(CUT, [
        '<use xlink:href="#bar-vertical" x="60" y="0"/>',
        '<use href="#bar-horizontal" x="0" y="0" width="120" height="120"/>',
    ])
    cases.append((
        "use-references",
        mm_doc(120, defs + uses, [("xlink", NS_XLINK)]),
        facts(FOUR_SQUARES_BOARD, "canvas", 4, FOUR_SQUARES_JUNCTIONS, 0),
    ))

    # The same 127 mm drawing in four units. 127 mm is exactly 12.7 cm, 5 in and 360 pt.
    # Four squares: V = 4 + 4 + 1 = 9, E = 8 + 4 = 12, bounded = 12 - 9 + 1 = 4.
    for unit, mm_per_unit in (("mm", 1.0), ("cm", 10.0), ("in", 25.4), ("pt", 25.4 / 72)):
        size = 127 / mm_per_unit
        mid = 63.5 / mm_per_unit
        stroke = 0.3 / mm_per_unit
        body = group(
            f' stroke="#000" stroke-width="{num(stroke)}" fill="none"',
            [line(mid, 0, mid, size), line(0, mid, size, mid)],
        )
        cases.append((
            f"units-{unit}",
            svg_doc(f"{num(size)}{unit}", f"{num(size)}{unit}", size, size, body),
            facts((0, 0, 127, 127), "canvas", 4, FOUR_SQUARES_JUNCTIONS, 0, stroke=0.3),
        ))

    cases.append((
        "units-px",
        four_squares_doc("120px", "120px", 120, 120),
        refused("no-physical-size"),
    ))
    cases.append((
        "units-none",
        four_squares_doc("120", "120", 120, 120),
        refused("no-physical-size"),
    ))

    # Plain lines-only: a vertical line, a horizontal line from it to the board edge, and a
    # circle (r 20) centred on that horizontal line, crossing it at (60,60) and (100,60).
    # V = 4 corners + (40,0) + (40,120) + (120,60) + T (40,60) + 2 circle crossings = 10.
    # E = board 7 (top 2, bottom 2, left 1, right 2) + vertical 2 + horizontal 3 + arcs 2 = 14.
    # bounded = 14 - 10 + 1 = 5 (left strip, right-upper, right-lower, two half discs).
    cases.append((
        "lines-only",
        mm_doc(120, group(CUT, [
            line(40, 0, 40, 120),
            line(40, 60, 120, 60),
            circle(80, 60, 20),
        ])),
        facts(FOUR_SQUARES_BOARD, "canvas", 5, {3: 4, 4: 2}, 0),
    ))

    # Legacy file: canvas 150 x 160 mm, board is a dashed grey rectangle at (15,15), 120 x 120.
    # A white unstroked background covers the canvas; a black scale bar and grey labels sit
    # outside the board. Cut lines form a T: V = 4 + (55,15) + (55,135) + (135,75) + T = 8,
    # E = 7 board + 3 = 10, bounded = 3.
    legacy = [
        rect(0, 0, 150, 160, ' id="bg-white" fill="#fff"'),
        rect(15, 15, 120, 120,
             ' id="board-outline" fill="none" stroke="#888" stroke-width="0.3" stroke-dasharray="2 1"'),
        *group(CUT, [
            line(55, 15, 55, 135),
            line(55, 75, 135, 75),
            line(15, 148, 65, 148, ' id="scale-bar"'),
        ]),
        text(15, 9, 5, ' id="label-title" fill="#888"', "Pattern title"),
        text(15, 157, 5, ' id="label-scale" fill="#888"', "50 mm"),
    ]
    cases.append((
        "legacy-canvas-larger",
        svg_doc("150mm", "160mm", 150, 160, legacy),
        facts(
            (15, 15, 120, 120), "legacy-rect", 3, {3: 4}, 0,
            ignored=[
                ("bg-white", "not-black"),
                ("board-outline", "dashed"),
                ("label-scale", "text"),
                ("label-title", "text"),
                ("scale-bar", "outside-board"),
            ],
        ),
    ))

    # Black lines inside a display:none group do not count. Only the vertical line is a cut line.
    # V = 4 + 2 = 6, E = 6 board + 1 = 7, bounded = 2.
    hidden = group(' id="hidden-group" style="display:none"' + CUT, [
        line(0, 40, 120, 40, ' id="hidden-upper"'),
        line(0, 80, 120, 80, ' id="hidden-lower"'),
    ])
    cases.append((
        "hidden-group",
        mm_doc(120, group(CUT, [line(60, 0, 60, 120)]) + hidden),
        facts(
            FOUR_SQUARES_BOARD, "canvas", 2, {3: 2}, 0,
            ignored=[("hidden-lower", "hidden"), ("hidden-upper", "hidden")],
        ),
    ))

    matching = [
        '<kns:pattern version="1" units="mm">',
        '  <kns:board x="0" y="0" width="120" height="120"/>',
        "  <kns:fabrics>",
        '    <kns:fabric id="indigo" name="Indigo cotton" class="cotton" print="solid" finish="matte" L="0.39" C="0.11" h="274"/>',
        '    <kns:fabric id="sky" name="Sky cotton" class="cotton" print="solid" finish="matte" L="0.76" C="0.06" h="254"/>',
        '    <kns:fabric id="gold" name="Gold brocade" class="brocade" print="large-print" finish="metallic" L="0.74" C="0.13" h="89"/>',
        "  </kns:fabrics>",
        "  <kns:regions>",
        '    <kns:region id="nw" x="30" y="30" fabric="indigo" tuck="1"/>',
        '    <kns:region id="ne" x="90" y="30" fabric="sky" tuck="2"/>',
        '    <kns:region id="sw" x="30" y="90" fabric="sky" tuck="3"/>',
        '    <kns:region id="se" x="90" y="90" fabric="gold" label="Corner" tuck="4"/>',
        "  </kns:regions>",
        "  <kns:edges>",
        '    <kns:edge a="nw" b="ne" x="60" y="30" tag="related"/>',
        '    <kns:edge a="ne" b="se" x="90" y="60" tag="distinct"/>',
        "  </kns:edges>",
        "</kns:pattern>",
    ]
    cases.append((
        "enriched-matching",
        enriched_doc(matching),
        facts(FOUR_SQUARES_BOARD, "metadata", 4, FOUR_SQUARES_JUNCTIONS, 0, warnings=[]),
    ))

    # The same file with two more schemes. "white" is a different fabric in each, and the first scheme leaves a
    # region without a fabric.
    schemes = [matching[0].replace(">", ' scheme="Indigo and gold">')] + matching[1:-1] + [
        "  <kns:schemes>",
        '    <kns:scheme id="blue-white" name="Blue and white">',
        "      <kns:fabrics>",
        '        <kns:fabric id="navy" name="Navy cotton" class="cotton" print="solid" finish="matte" L="0.3" C="0.1" h="266"/>',
        '        <kns:fabric id="white" name="White cotton" class="cotton" print="solid" finish="matte" L="0.98" C="0"/>',
        "      </kns:fabrics>",
        "      <kns:fills>",
        '        <kns:fill region="nw" fabric="navy"/>',
        '        <kns:fill region="ne" fabric="white"/>',
        '        <kns:fill region="sw" fabric="white"/>',
        "      </kns:fills>",
        "    </kns:scheme>",
        '    <kns:scheme id="reds" name="Warm reds">',
        "      <kns:fabrics>",
        '        <kns:fabric id="garnet" name="Garnet silk" class="silk" print="solid" finish="sheen" L="0.38" C="0.15" h="22"/>',
        '        <kns:fabric id="coral" name="Coral silk" class="silk" print="solid" finish="sheen" L="0.7" C="0.16" h="28"/>',
        '        <kns:fabric id="white" name="Cream silk" class="silk" print="solid" finish="sheen" L="0.95" C="0.03" h="90"/>',
        "      </kns:fabrics>",
        "      <kns:fills>",
        '        <kns:fill region="nw" fabric="garnet"/>',
        '        <kns:fill region="ne" fabric="white"/>',
        '        <kns:fill region="sw" fabric="coral"/>',
        '        <kns:fill region="se" fabric="garnet"/>',
        "      </kns:fills>",
        "      <kns:edges>",
        '        <kns:edge a="nw" b="sw" x="30" y="60" tag="related"/>',
        '        <kns:edge a="nw" b="ne" x="60" y="30" tag="distinct"/>',
        "      </kns:edges>",
        "    </kns:scheme>",
        "  </kns:schemes>",
        matching[-1],
    ]
    cases.append((
        "enriched-schemes",
        enriched_doc(schemes),
        facts(FOUR_SQUARES_BOARD, "metadata", 4, FOUR_SQUARES_JUNCTIONS, 0, warnings=[]),
    ))

    # Enriched, metadata out of step with the drawing (still valid against the schema):
    #   ne anchor (140,30) is outside the board       -> anchor-outside-board
    #   sw anchor (30,60) lies on the horizontal line -> anchor-on-line
    #   se refers to fabric "gold", which is absent    -> unknown-fabric
    #   edge nw-se: the two regions meet only at the centre point -> edge-not-shared
    stale = [
        '<kns:pattern version="1" units="mm">',
        '  <kns:board x="0" y="0" width="120" height="120"/>',
        "  <kns:fabrics>",
        '    <kns:fabric id="indigo" name="Indigo cotton" class="cotton" print="solid" finish="matte" L="0.39" C="0.11" h="274"/>',
        '    <kns:fabric id="sky" name="Sky cotton" class="cotton" print="solid" finish="matte" L="0.76" C="0.06" h="254"/>',
        "  </kns:fabrics>",
        "  <kns:regions>",
        '    <kns:region id="nw" x="30" y="30" fabric="indigo" tuck="1"/>',
        '    <kns:region id="ne" x="140" y="30" fabric="sky" tuck="2"/>',
        '    <kns:region id="sw" x="30" y="60" fabric="sky" tuck="3"/>',
        '    <kns:region id="se" x="90" y="90" fabric="gold" tuck="4"/>',
        "  </kns:regions>",
        "  <kns:edges>",
        '    <kns:edge a="nw" b="se" x="60" y="60" tag="related"/>',
        "  </kns:edges>",
        "</kns:pattern>",
    ]
    cases.append((
        "enriched-stale",
        enriched_doc(stale),
        facts(
            FOUR_SQUARES_BOARD, "metadata", 4, FOUR_SQUARES_JUNCTIONS, 0,
            warnings=["anchor-outside-board", "anchor-on-line", "unknown-fabric", "edge-not-shared"],
        ),
    ))

    return cases


def expected_files():
    files = {}
    for name, svg, record in build_cases():
        files[f"fixtures/{name}.svg"] = svg.encode("utf-8")
        files[f"conformance/{name}.json"] = (json.dumps(record, indent=2) + "\n").encode("utf-8")
    return files


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true",
                        help="compare generated output with the files on disk; exit 1 on any difference")
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent,
                        help="directory holding fixtures/ and conformance/ (default: repo root)")
    args = parser.parse_args(argv)

    out = args.out
    files = expected_files()

    if args.check:
        problems = []
        for rel, data in sorted(files.items()):
            path = out / rel
            if not path.is_file():
                problems.append(f"missing: {rel}")
            elif path.read_bytes() != data:
                problems.append(f"differs: {rel}")
        for folder, pattern in (("fixtures", "*.svg"), ("conformance", "*.json")):
            found = sorted((out / folder).glob(pattern)) if (out / folder).is_dir() else []
            for path in found:
                rel = f"{folder}/{path.name}"
                if rel not in files:
                    problems.append(f"extra: {rel}")
        if problems:
            print("\n".join(problems))
            return 1
        print(f"{len(files)} files match")
        return 0

    for rel, data in sorted(files.items()):
        path = out / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    print(f"wrote {len(files)} files under {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
