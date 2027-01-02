# Kinusaiga Pattern Format, version 1

A kinusaiga pattern is a set of cut lines on a board. Grooves are cut along the lines, and the edges of a fabric are tucked into the grooves around each region. This document specifies an SVG file format for those patterns.

The format has two levels:

- **Lines-only.** A plain SVG that holds the cut lines at real size and nothing else. It opens and prints correctly in browsers, Inkscape and Illustrator, and is a complete pattern on its own.
- **Enriched.** The same file, plus a `<kns:pattern>` element inside the SVG `<metadata>` element. It records the board, fabrics, which fabric goes in which region, and tags on the edges between regions.

Regions are never stored as shapes. A reader always rebuilds them from the cut lines, so the drawing stays the single source of truth. The metadata points at regions with anchor points, and stays correct when someone redraws or splits a line.

The key words "must", "must not", "should" and "may" are used as in RFC 2119.

## Contents

1. [Units and size](#1-units-and-size)
2. [Cut lines](#2-cut-lines)
3. [The board](#3-the-board)
4. [Regions](#4-regions)
5. [The enriched level](#5-the-enriched-level)
6. [Matching metadata to the drawing](#6-matching-metadata-to-the-drawing)
7. [Versioning](#7-versioning)
8. [Pitfalls](#8-pitfalls)
9. [Examples](#9-examples)
10. [Licence](#10-licence)

## 1. Units and size

A pattern file must have a physical size.

- Writers must give the root `<svg>` a `width` and `height` in `mm`, and a `viewBox` whose width and height equal those values. One user unit is then one millimetre, and every coordinate in the file reads directly in mm.
- Readers should also accept `cm`, `in`, `pt` and `pc` on `width` and `height`, and convert through the `viewBox`.
- A file whose `width` and `height` are in `px`, or have no unit, has no physical size. Different programs assume different pixel densities (Inkscape uses 96 per inch, and older Illustrator files assume 72), so a reader must not guess one silently. It should refuse the file, or ask the user for the density or for the board's real size.

Writers should not put a `transform` on the root `<svg>` or wrap the whole drawing in a scaling group. Readers must still apply any transforms they find (see [Cut lines](#2-cut-lines)).

## 2. Cut lines

### 2.1 How to draw them

In a pattern file written to this specification:

- Every cut line is drawn exactly once. Two shapes must not share a stretch of line, such as two touching rectangles that both draw their common side.
- Cut lines are solid black strokes, 0.3 mm wide, with no fill: `stroke="#000" stroke-width="0.3" fill="none"`.
- Lines that should meet must actually meet: an endpoint lies on the line it joins, and lines that cross are drawn crossing.
- Cut lines may be `<line>`, `<polyline>`, `<polygon>`, `<rect>`, `<circle>`, `<ellipse>` or `<path>` elements, including arcs and Bézier curves. Writers should keep curves as curves rather than flattening them, because tools use the true curve.

### 2.2 How readers classify elements

Real files carry more than cut lines: labels, guides, scale bars and notes. A reader decides what is a cut line from each element's computed style, after resolving presentation attributes, the `style` attribute, `<style>` sheets, inheritance and `<use>` references:

- **Cut line:** a stroked shape whose stroke colour is black-ish (each of the red, green and blue channels at 20% or less) and is not dashed (no `stroke-dasharray`, or `none`).
- **Not a cut line:** any stroke in grey or another colour, any dashed stroke, all text, and anything hidden by `display:none`, `visibility:hidden` or `stroke:none`.
- **Filled shapes** with no stroke are not cut lines. A shape drawn as a filled outline of a line, as some programs export strokes, is not a cut line either, because its centre line is ambiguous. Readers should report such shapes so the author can redraw them.

Readers must list every element they ignore, with the reason, rather than dropping it silently. An element they can't interpret (a mask, a clip path, an embedded image, an unsupported CSS selector) is ignored and listed the same way.

Stroke widths are measured in mm after all transforms. Under a non-uniform scale, a stroke has a minimum and a maximum width.

## 3. The board

The board is the rectangle the pattern is cut into. Readers find it in this order and use the first that applies:

1. A `<kns:board>` element in the metadata (see [The enriched level](#5-the-enriched-level)).
2. An element marked `data-kns-role="board"`. Its bounding box, after transforms, is the board.
3. For files that predate this format: the largest stroked rectangle whose stroke is not black and which contains most of the black cut-line geometry. Dashed rectangles are preferred. Shapes with a fill and no stroke, such as a white background, never count.
4. Otherwise, the canvas itself: the `viewBox` rectangle. This is the normal case for a lines-only file, where the canvas is the board.

Writers should mark the board explicitly when the canvas is larger than the board, for example to leave room for a title or a scale bar.

Anything wholly outside the board is not part of the pattern and readers ignore it. Lines that cross the board edge are clipped to it. The board edge is itself a boundary of every region it touches.

## 4. Regions

A region is a closed area that takes one fabric. Formally, the regions are the bounded faces of the arrangement formed by the cut lines and the board edge, inside the board.

To build the arrangement, readers clean up the small drawing errors every real file has. These are the default tolerances. Readers should let users change them and should report the values they used:

| Step | Default |
|---|---|
| Merge line endpoints closer than | 0.1 mm |
| Snap an endpoint onto a line it nearly touches (a T-junction) when closer than | 0.1 mm |
| Flatten curves so the polyline stays within | 0.02 mm of the true curve |
| Merge overlapping duplicate lines closer than | 0.05 mm |

Then readers split lines where they cross and trace the faces. A line that ends without meeting another line does not close a region. It stays in the drawing as a dangling line.

Readers should report how many endpoints they merged, snapped, split and dropped, so the author can see what was changed.

## 5. The enriched level

The enriched level adds one element, `<kns:pattern>`, inside the root SVG's `<metadata>` element. Its namespace is:

```
https://makyrie.com/ns/kinusaiga/1
```

The prefix `kns` is a convention. Readers must match on the namespace, not the prefix.

The schema is [`schema/kns-1.xsd`](../schema/kns-1.xsd). It declares only `kns` elements, so validate the extracted `<kns:pattern>` element against it, not the whole SVG.

### 5.1 Elements

All lengths and coordinates are in the SVG's user coordinate system: the root `viewBox`, before any element's `transform`. In a file written to this specification one user unit is one millimetre (see [Units and size](#1-units-and-size)), so they read directly in mm. That is what `units="mm"` declares.

`<kns:pattern version="1" units="mm">` is the root. `version` is the format version this file was written for, and `units` is always `mm`. An optional `scheme` names the pattern's own set of fabrics (see [Schemes](#56-schemes)). It may contain, in this order:

- `<kns:board x y width height>`: the board rectangle.
- `<kns:fabrics>`, containing `<kns:fabric>` elements:
  - `id` (required): an identifier, unique among fabrics.
  - `name`: a human-readable name.
  - `class`: what the fabric is, such as `cotton` or `silk` (see [Fabric type, print and finish](#54-fabric-type-print-and-finish)).
  - `print`: the pattern printed or woven into it, such as `solid` or `stripe`.
  - `finish`: how it catches light, such as `matte`.
  - `L`, `C`, `h`: the fabric's main colour in OKLCH (see [Fabric colour](#52-fabric-colour)).
  - `<kns:color L C h share>` elements: the fabric's palette, for a fabric with more than one colour (see [Fabric palette](#55-fabric-palette)).
- `<kns:regions>`, containing `<kns:region>` elements:
  - `id` (required): an identifier, unique among regions.
  - `x`, `y` (required): the anchor, a point inside the region.
  - `fabric`: the `id` of the fabric that goes in this region.
  - `label`: a human-readable name.
  - `tuck`: the order in which this region is tucked, starting at 1.
- `<kns:edges>`, containing `<kns:edge>` elements:
  - `a`, `b` (required): the ids of the two regions that share the edge.
  - `x`, `y` (required): a point on or near the shared boundary.
  - `tag`: how the fabrics on the two sides relate. `same` means the same fabric, `related` means related fabrics, such as two shades of one colour, and `distinct` means unrelated fabrics. An edge with no tag is `distinct`.
- `<kns:schemes>`, containing `<kns:scheme>` elements: other sets of fabrics for the same drawing (see [Schemes](#56-schemes)).

Every element may carry extra attributes from any namespace. `<kns:pattern>`, `<kns:fabric>` and `<kns:scheme>` may also contain extra elements from other namespaces, after the elements listed here. Readers must keep what they don't understand when they rewrite a file.

### 5.2 Fabric colour

A fabric's colour is given in OKLCH, the polar form of the [OKLab](https://bottosson.github.io/posts/oklab/) colour space, as defined in [CSS Color Module Level 4](https://www.w3.org/TR/css-color-4/#ok-lab). OKLab has a single definition with a D65 white point, so the three numbers need no further qualification. They are the same numbers as in the CSS notation `oklch(L C h)`.

- `L`: lightness, from 0 (black) to 1 (white).
- `C`: chroma, 0 or more. 0 is a neutral grey. Colours inside sRGB stay below about 0.33.
- `h`: hue angle in degrees, from 0 up to but not including 360.

All three are optional. A fabric with no colour is still a valid fabric. A neutral has no hue, so writers should leave `h` out when `C` is 0, and readers must ignore `h` when `C` is 0.

A print has many colours. `L`, `C` and `h` give its main colour, the one that covers the most area. They are not an average, which can be a colour that appears nowhere on the fabric. For navy with white dots, they give the navy. The other colours go in the [palette](#55-fabric-palette).

To compare two colours, readers should convert to OKLab (`a = C·cos h`, `b = C·sin h`) and take the straight-line distance. Comparing hue angles directly goes wrong near 0 and for near-neutral colours.

Early version 1 files gave the colour in CIELAB instead, as `L`, `a` and `b` with `L` from 0 to 100. A fabric that has `a` or `b` but neither `C` nor `h` is in that older form. Readers must warn (`invalid-value`) and ignore its `L`, and keep `a` and `b` like any other attribute they don't understand.

### 5.3 Anchors

Writers should place each region's anchor at the point inside the region that is farthest from its edges (its pole of inaccessibility). That keeps the anchor inside the region when a nearby line is nudged or a small detail is added.

### 5.4 Fabric type, print and finish

Three optional attributes describe a fabric besides its colour. Each answers one question, so a fabric can be a matte quilting cotton with a large print.

| Attribute | What it says | Suggested values |
|---|---|---|
| `class` | What the fabric is | `shirting`, `cotton`, `quilting-cotton`, `lawn`, `chambray`, `linen`, `knit`, `silk`, `satin`, `crepe`, `velvet`, `brocade`, `lame`, `sheer`, `synthetic`, `flannel`, `wool`, `felt`, `canvas`, `denim`, `corduroy`, `upholstery`, `home-decor` |
| `print` | The pattern on it | `solid`, `tonal`, `small-print`, `large-print`, `stripe`, `plaid` |
| `finish` | How it catches light | `matte`, `sheen`, `metallic` |

`tonal` means a print in shades of one colour, which reads as a solid from a distance.

Writers should use a suggested value when one fits, and may use any other. Readers must accept any value without a warning, and should ignore case when they compare values.

Files written before `print` and `finish` existed may use `class` for a fabric's look, as `solid`, `print` or `metallic`. Readers should not take those as a kind of fabric.

### 5.5 Fabric palette

A fabric with more than one colour may list them as `<kns:color>` elements inside its `<kns:fabric>`. A reader can then tell, for example, that a white-dotted navy shares a colour with the white fabric beside it.

```xml
<kns:fabric id="dots" name="Navy with white dots" print="small-print" L="0.38" C="0.12" h="266">
  <kns:color L="0.38" C="0.12" h="266" share="0.61"/>
  <kns:color L="0.98" C="0" share="0.39"/>
</kns:fabric>
```

- `L`, `C` (required) and `h`: the colour in OKLCH, with the same ranges as [Fabric colour](#52-fabric-colour). `h` is required unless `C` is 0.
- `share` (required): the part of the fabric's area this colour covers, above 0 and up to 1.

The palette is optional, and a fabric without one is still valid. Writers should:

- list the colour with the largest share first, and give the same colour as the fabric's own `L`, `C` and `h`, so that readers that ignore palettes still get the main colour
- merge shades too close to tell apart, and keep to about five colours
- give shares of the whole fabric. They add up to about 1, or less if small colours are left out.

Readers must drop a palette colour that has a missing or invalid value, with a warning, and keep the rest. If a fabric has a palette but no `L`, `C` and `h`, readers may use the palette colour with the largest share as its main colour. If the two disagree, the fabric's own `L`, `C` and `h` win.

A tool that needs one overall lightness for a print, as it reads from far away, can average the palette by share. It should average in linear light, not average the `L` values.

### 5.6 Schemes

One drawing can be made in many sets of fabrics. A designer can offer several in one file, and a tool can let the maker choose between them.

The pattern's own fabrics, regions and edges are the main scheme. A reader that doesn't know about schemes shows that one. The others go in `<kns:schemes>`, and each `<kns:scheme>` has:

- `id` (required): an identifier, unique among schemes.
- `name`: a human-readable name.
- `<kns:fabrics>`: the scheme's fabrics, written as in the pattern.
- `<kns:fills>`, containing `<kns:fill>` elements:
  - `region` (required): the `id` of one of the pattern's regions.
  - `fabric` (required): the `id` of one of the scheme's own fabrics.
- `<kns:edges>`: edge tags, written as in the pattern.

```xml
<kns:schemes>
  <kns:scheme id="blue-white" name="Blue and white">
    <kns:fabrics>
      <kns:fabric id="navy" name="Navy cotton" L="0.3" C="0.1" h="266"/>
      <kns:fabric id="white" name="White cotton" L="0.98" C="0"/>
    </kns:fabrics>
    <kns:fills>
      <kns:fill region="nw" fabric="navy"/>
      <kns:fill region="ne" fabric="white"/>
    </kns:fills>
  </kns:scheme>
</kns:schemes>
```

A scheme changes only the fabrics. Anchors, labels and the tucking order are the pattern's, and are not repeated.

- A scheme lists every fabric it uses. Its fabric ids are separate from the pattern's and from other schemes', so `white` can be a different fabric in each.
- A region with no fill has no fabric in that scheme. If a scheme fills a region twice, the first fill counts.
- A scheme's edges replace the pattern's. An edge that is `related` in one scheme may be `distinct` in another, so the pattern's tags say nothing about a scheme, even one with no edges of its own.

Writers should name every scheme in a file that has more than one. The `scheme` attribute of `<kns:pattern>` is the main scheme's name. A tool that changes the pattern's own fabrics should remove that name or replace it.

## 6. Matching metadata to the drawing

Readers always rebuild regions from the lines first, then attach the metadata:

- **Regions.** A region entry binds to the region that contains its anchor point.
- **Edges.** An edge entry binds to the part of the boundary between regions `a` and `b` that is nearest its point, if that part is within 1 mm of the point.
- **Board.** `<kns:board>` sets the board, as in [The board](#3-the-board).

Metadata that doesn't match the drawing produces warnings, never errors. The drawing wins. Readers must warn in the cases below. The codes give tools a shared vocabulary; the wording of the message is up to the reader.

| Code | When |
|---|---|
| `anchor-outside-board` | A region's anchor lies outside the board. |
| `anchor-on-line` | A region's anchor lies on a cut line, so it binds to no region. |
| `duplicate-region-binding` | Two region entries bind to the same region. |
| `duplicate-id` | Two fabrics in one scheme, two regions, or two schemes share an id, or a scheme fills one region twice. |
| `unknown-fabric` | A region entry, or a scheme's fill, refers to a fabric id that doesn't exist in its scheme. |
| `unknown-region` | A scheme fills a region id that doesn't exist. |
| `edge-not-shared` | An edge entry names regions that don't share a boundary, or a region id that doesn't exist. |
| `edge-point-too-far` | An edge entry's point is more than 1 mm from the shared boundary of its regions. |
| `invalid-value` | An attribute has a value outside its allowed set, such as an unknown edge tag, a non-numeric coordinate, a fabric lightness above 1, a palette `share` of 0, or a fabric colour in the older CIELAB form (see [Fabric colour](#52-fabric-colour)). The reader ignores that value: an edge with an unknown tag is treated as untagged (`distinct`). A palette colour with an invalid value is dropped. |
| `missing-required` | A required attribute is missing. The entry is dropped. For a region with no anchor, the warning names its id. |
| `newer-version` | The file's `version` is higher than the reader supports. |

The first three codes and the two edge codes need the rebuilt regions, so only a reader that rebuilds the drawing can raise them, including `edge-not-shared` for a region id that doesn't exist. A metadata-only reader raises the other six. A reader needs to check a scheme's edges against the drawing only when it uses that scheme.

Regions with no metadata entry are simply unassigned. That is not an error.

## 7. Versioning

The namespace URI carries the major version (`/1`). The `version` attribute carries the format version the file was written for.

- A reader for version 1 that meets a higher `version` in the same namespace should read the elements and attributes it knows, keep the rest, and warn once that the file is newer than it supports.
- Version 1 files are valid against `kns-1.xsd`. Files written for a later version may not be.
- A change that would make existing readers misread a file gets a new namespace URI.
- One change broke that rule, before the format was in use: fabric colour moved from CIELAB to OKLCH within version 1. Files in the older form may not be valid against `kns-1.xsd`, and readers detect them as [Fabric colour](#52-fabric-colour) describes.

## 8. Pitfalls

**`vector-effect="non-scaling-stroke"`.** This makes a stroke keep its on-screen width as the view is zoomed or the file is scaled, so its width in mm depends on how the file is displayed. It must not be used on cut lines. Write the stroke width in mm and let it scale.

**Pixel units.** See [Units and size](#1-units-and-size). Exporting at the wrong density scales the whole pattern, and the error is easy to miss on screen.

**Strokes outlined as fills.** Some export settings turn every stroke into a thin filled shape. The file still looks right, but it no longer holds cut lines. Export strokes as strokes.

**Duplicate shared edges.** Two shapes that touch both draw their shared side, so that groove would be cut twice. Draw each line once.

**Signed files.** Some files carry a content-provenance signature, such as a C2PA manifest, that covers the exact bytes of the file. Adding or changing `<kns:pattern>` changes those bytes, so enriching a signed file invalidates its signature. Keep the signed original if the signature matters.

## 9. Examples

### 9.1 Lines-only

A 120 mm square board, with two crossing diagonals and a circle. The canvas is the board.

```svg
<svg xmlns="http://www.w3.org/2000/svg"
     width="120mm" height="120mm" viewBox="0 0 120 120">
  <g stroke="#000" stroke-width="0.3" fill="none">
    <line x1="0" y1="0" x2="120" y2="120"/>
    <line x1="0" y1="120" x2="120" y2="0"/>
    <circle cx="60" cy="30" r="15"/>
  </g>
</svg>
```

The two diagonals divide the board into four triangles. The circle lies wholly inside the top triangle, so it adds a fifth region there, and the top triangle becomes the area around the circle.

### 9.2 Lines-only with a marked board

A canvas with room for a title, where the board is marked explicitly:

```svg
<svg xmlns="http://www.w3.org/2000/svg"
     width="140mm" height="150mm" viewBox="0 0 140 150">
  <rect data-kns-role="board" x="10" y="10" width="120" height="120"
        fill="none" stroke="#888" stroke-width="0.3" stroke-dasharray="2 1"/>
  <g transform="translate(10,10)" stroke="#000" stroke-width="0.3" fill="none">
    <line x1="60" y1="0" x2="60" y2="120"/>
    <line x1="0" y1="60" x2="120" y2="60"/>
  </g>
  <text x="10" y="142" font-size="6" fill="#888">Four squares</text>
</svg>
```

The dashed grey rectangle and the text are not cut lines. The two black lines divide the board into four squares.

### 9.3 Enriched

The four-squares pattern, with fabrics, regions and edge tags:

```svg
<svg xmlns="http://www.w3.org/2000/svg"
     xmlns:kns="https://makyrie.com/ns/kinusaiga/1"
     width="120mm" height="120mm" viewBox="0 0 120 120">
  <metadata>
    <kns:pattern version="1" units="mm">
      <kns:board x="0" y="0" width="120" height="120"/>
      <kns:fabrics>
        <kns:fabric id="indigo" name="Indigo cotton" class="cotton" print="solid" finish="matte" L="0.39" C="0.11" h="274"/>
        <kns:fabric id="sky" name="Sky cotton" class="cotton" print="solid" finish="matte" L="0.76" C="0.06" h="254"/>
        <kns:fabric id="gold" name="Gold brocade" class="brocade" print="large-print" finish="metallic" L="0.74" C="0.13" h="89"/>
      </kns:fabrics>
      <kns:regions>
        <kns:region id="nw" x="30" y="30" fabric="indigo" tuck="1"/>
        <kns:region id="ne" x="90" y="30" fabric="sky" tuck="2"/>
        <kns:region id="sw" x="30" y="90" fabric="sky" tuck="3"/>
        <kns:region id="se" x="90" y="90" fabric="gold" label="Corner" tuck="4"/>
      </kns:regions>
      <kns:edges>
        <kns:edge a="nw" b="ne" x="60" y="30" tag="related"/>
        <kns:edge a="ne" b="se" x="90" y="60" tag="distinct"/>
      </kns:edges>
    </kns:pattern>
  </metadata>
  <g stroke="#000" stroke-width="0.3" fill="none">
    <line x1="60" y1="0" x2="60" y2="120"/>
    <line x1="0" y1="60" x2="120" y2="60"/>
  </g>
</svg>
```

## 10. Licence

This specification, the schema in `schema/` and the fixtures in `fixtures/` and `conformance/` are dedicated to the public domain under [CC0 1.0](../LICENSE-CC0). The reader/writer code in `src/` is licensed under [Apache-2.0](../LICENSE).
