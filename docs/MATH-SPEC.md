# Math spec

The lamp's geometry, the correct behavior of each math routine in `src/lib/`, the sources they come
from, and where the code deviates.

Tests: `tests/spec/`. `Dn` in a test's name is the deviation it guards against, `On` the decision. A new
deviation gets the next id, a row under "Deviations" and a test marked `test.fail()` that asserts the
spec: it fails until the math is fixed, and the fix drops the marker.

## Sources

| Ref | Source |
| --- | --- |
| STL | 3D Systems, *StereoLithography Interface Specification*, October 1989; as reprinted in M. Burns, *Automated Fabrication* (Prentice Hall, 1993), §6.5, <https://www.fabbers.com/tech/STL_Format> |
| LoC | Library of Congress, *STL (STereoLithography) File Format, Binary*, fdd000505, <https://www.loc.gov/preservation/digital/formats/fdd/fdd000505.shtml> |
| 709 | ITU-R BT.709-6 (2015), derivation of the luminance signal: Y' = 0.2126 R' + 0.7152 G' + 0.0722 B' |
| sRGB | IEC 61966-2-1:1999: sRGB uses the BT.709 primaries and D65 white |
| FE | W3C, *Filter Effects Module Level 1*, §13.1.1 `grayscale`: weights 0.2126, 0.7152, 0.0722 |
| PD | T. Porter, T. Duff, "Compositing Digital Images", SIGGRAPH 1984 |
| CC4 | W3C, *CSS Color Module Level 4*, §13.4 "Interpolating with Alpha": premultiply, interpolate, divide by the interpolated alpha |
| HTML | WHATWG HTML Standard, canvas section "Premultiplied alpha and the 2D rendering context"; `getImageData` returns non-premultiplied RGBA |
| PMP | M. Botsch et al., *Polygon Mesh Processing* (2010), mesh topology: a closed oriented 2-manifold uses each edge in two faces, in opposite directions (section number not checked) |
| DT | Divergence theorem: the volume of a closed, outward-oriented triangle mesh is the sum of signed tetrahedra (a, b, c, origin), det[a b c] / 6 |
| ST | Similar triangles: a straight ray from a point on the axis at height h, through a point at distance R and height z, meets the plane z = 0 at distance R h / (h - z) |
| TL | LED tea lights: 38 mm wide and 38 mm high with the flame, [Major Brushes data sheet](https://static.rapidonline.com/pdf/22-0366_v1.pdf); 39 mm wide, [IKEA SKATGÅS](https://www.ikea.com/de/en/p/skatgas-led-tealight-white-90620109). Flame 8.5 to 10.7 mm wide and 18 to 23 mm high, measured on photos; no maker gives it |
| PLA | Prusa Polymers, [Prusament PLA data sheet](https://cdn.shopify.com/s/files/1/1745/6181/files/PRUSA_PLA_TechSheet_ENG.pdf): heat deflection temperature 55 °C at 0.45 MPa (ISO 75). One brand under one load, so a guide, not a limit for all PLA |
| BS | Bambu Studio, [`TreeSupport.cpp`](https://github.com/bambulab/BambuStudio/blob/9d78c04efd9d0bb9354c1b7ee547a291c5d9f50e/src/libslic3r/Support/TreeSupport.cpp), `detect_overhangs`: a part with nothing under it is a "floating region"; one that sticks out more than 3 mm past the layer under it is a cantilever |

## The lamp

The lamp stands on the table around an LED tea light that lies face down on a ledge at the top. The wall
under it leans out and holds the picture as openings; above its widest point the lamp narrows again
toward the tea light. LED only: the wall is 1 to 10 cm from the light, and PLA can
go soft from about 55 °C [PLA].

Sizes in mm, around the z axis, with the table at z = 0. They are app rules, chosen for a light about
9 mm wide [TL]: a wall far from the light and close to the table keeps the picture sharp.

| Size | Value | In `src/lib/` |
| --- | --- | --- |
| Height of the light, h | 85: the middle of what shines, 7 below the face of the tea light | `LIGHT_HEIGHT`, `LIGHT_BELOW_FACE` |
| Foot, R: from the axis to the middle of the wall | 30 | `FOOT_RADIUS` |
| Lean of the wall, k: outward per mm of height | 0.85, which is 40 degrees | `LEAN` |
| Radius of the picture on the table | 120 | `PICTURE_RADIUS` |
| Wall | 1.2, square to the surface; over the widest point nominal, from 1.1 with a small tea light | `WALL_THICKNESS` |
| Solid wall under and over the picture | 2 and 1 | `FOOT_HEIGHT`, `RIM_HEIGHT` |
| Pocket | 2 wider than the tea light, and 4 less deep, so that it can be taken out | `POCKET_CLEARANCE`, `TEA_LIGHT_GRIP` |
| Ledge | 2.5 wide, at z = 92 | `LEDGE_WIDTH` |

At the page's default tea light (38 wide, 16 deep) the lamp is 131 wide and 104 high.

**From the table to the wall.** The middle of the wall is at distance R + k z from the axis, so its light
lands at r = h (R + k z) / (h - z) [ST]. Solved for z, the table at distance r is lit through the wall at

z = (r - R) / (k + r / h)

A surface that lies o outside the middle of the wall is cut at z = (r - R - o) / (k + r / h). Both sides of
the wall are cut on the same ray, so the openings follow the light. The solid foot ends at z = 2, where the
light lands at r = 32.5: the lit ring runs from there to 120, and what the picture has inside it is lost.

**The right way round.** The table is seen from above, as the picture is: x to the right, y up. Light from
the axis keeps its direction, so an opening at angle a lights the table at angle a, and the picture is cut
as it is seen, not mirrored.

**Once or four times.** Used once, the picture is 240 wide and its inscribed circle fills the circle of the
table. Used four times, it is 75.9 wide with its middle 75.9 from the axis, feet outward, a quarter turn
apart: the largest squares that fit between the diagonals and inside the circle (half a side is
120 / sqrt(10)).

**How sharp.** Not part of the math here. A simulation with a light 9 mm wide put the smallest detail
that still shows at 1 to 2 mm halfway out and at 2 to 4 mm at the rim. No print has been measured.

## Spec by routine

### `src/lib/image-processor.ts`

| Routine | Spec | Code |
| --- | --- | --- |
| `readPicture`, `isDark` | Luma of sRGB pixels uses the BT.709 weights [709, sRGB, FE]. A pixel is dark when alpha >= 128 and luma < threshold (app rule). A gray's luma is that gray, so a gray equal to the threshold is light. | Matches. The weights are whole numbers over 10,000: as fractions they round, and white comes out just under 255 |
| `isCellDark` | The average of the picture over the cell's place on the table. With alpha, average premultiplied color, then divide by the averaged alpha [CC4, PD]; canvas data is non-premultiplied [HTML]. | Points no more than a pixel apart, each the pixel it falls in. What is averaged is alpha * (threshold - luma) and alpha - 128, the distances to the two limits: the same decision except where an average lands exactly on a limit, and pixels that agree can't be rounded to the other side |
| `pixelAt` | The placement above: right way round, once or four times. | Matches |
| `processImage` | 175 rings of 0.5 mm from r = 32.5 to 120, each in 960 cells of at most 0.8 mm (app rule: finer than the light can show). Refused when no pixel is dark, and when every pixel is, because then there is no picture (app rule). | Matches |

### `src/lib/openings.ts`

Which dark cells are really cut. The rest of the wall must hold together and print without supports, so
every solid part needs something under it in the row below, in the order the rows are printed (rows are
0.12 to 0.4 mm high; a printed layer is 0.2). The limits are app rules. They are nominal: the wall is made of
whole cells of 0.2 to 0.4 mm, and widths are measured on its middle, so a bar is 1.0 to 1.4 mm wide, the
thinnest part 0.7 to 1.0 mm, and an opening can measure 12.1 mm on the outside.

| Routine | Spec | Code |
| --- | --- | --- |
| `cutThinParts` | No solid part is smaller than two printed lines of 0.42 mm by two layers of 0.2 mm. What is thinner is cut, not thickened: on the table it is a line of 1.1 mm halfway out and 1.6 mm at the rim, which the light hardly shows. | Matches: the cells that a piece of that size can cover stay (a morphological opening) |
| `cutUnheld` | A solid run rests on the wall below, over at least one line. Between two such places it is a bridge. An end may stick out 1 mm, a third of what a slicer takes for a cantilever [BS]. | Matches. The rest of the run is cut |
| `holdUp` | A bar holds what would cost more than 1.5 mm of the picture, measured outward on the table, if it were cut. Below that no bar is worth its shadow. | Matches. The bar goes under the middle of the stretch that loses too much, to the nearest wall it can reach by leaning at most 0.25 mm per mm of height: 42 degrees from upright, together with the wall. The rows from its foot up are then done again |
| `barWideOpenings` | No opening is wider than 12 mm around the wall. | Matches. 32 places around the lamp; a bar stands at each place where it crosses an opening that is too wide, from solid wall to solid wall |
| `separateTouchingHoles` | Two holes that touch only at a corner would share an edge between four facets [STL]. | The lower of the two cells is closed. The solid cells that met there are then joined by a whole cell |
| `explainNoOpenings` | The page offers a lamp only when at least one cell is cut (app rule). `exportSTL` doesn't check it: a solid wall is a valid mesh. | Matches. The mesh is built from the same `findHoles`, which doesn't depend on the tea light |

### `src/lib/preview.ts`

`drawPreview` shows the openings where they land: rows are rings of equal width on the table. It leaves
out the blur of a real light.

### `src/lib/stl-generator.ts`

| Routine | Spec | Code |
| --- | --- | --- |
| `generateSTL` | 80-byte header, uint32 LE facet count, then per facet: normal, three vertices (12 float32 LE), uint16 attribute = 0 [LoC, STL]. File size 84 + 50n. | Matches |
| `calculateNormal` | Unit normal by the right-hand rule from the vertex order [STL]. | Matches |
| `generateGeometry` facet orientation | Each normal points out of the material, and the vertices run counterclockwise seen from outside [STL]. Equivalently, every edge is used by its two facets in opposite directions [PMP] and the signed volume is positive [DT]. | Matches |
| `generateGeometry` topology | Each triangle shares two vertices with each neighbor (vertex-to-vertex rule) [STL]; so every edge is used by exactly two facets. | Matches. The wall is straight along each line between two columns, so a line only has a vertex where an opening on either side begins or ends, and the facets on both sides use all of them |
| `wallProfile`, `topProfile` | The lamp above. | Matches |
| `validateTeaLight` | The pocket, not the tea light, must fit: narrower than the lamp's widest point, with an opening for the light inside the ledge (app rule). | Matches. Every size the page offers fits |
| `toFacet` placement | All vertex coordinates positive and nonzero (all-positive octant) [STL]. | Matches. `generateGeometry` builds around the z axis, on z = 0; the export moves the lamp so that its lowest x, y and z are 0.01 mm |
| `formatStlNumber`, `generateAsciiSTL` | `solid` ... `facet normal` / `outer loop` / 3 x `vertex` / `endloop` / `endfacet` ... `endsolid` [STL]. Numbers in E form, for example `1.23456E+789` [STL]. | Matches. Nine significant digits, so every number reads back as the float32 in the binary file |

## Deviations

None open. D1 to D11 are fixed.

## Decisions

No primary source fixes these. The owner settled them on 2026-12-23 by picking the table lamp.

| Id | Topic | Decision |
| --- | --- | --- |
| O1 | From the picture to the wall | The picture lands on the table undistorted: "From the table to the wall" |
| O2 | Mirroring | It reads the right way round on the table: "The right way round" |
| O3 | Shape | A cone with a wall of 1.2 mm; no solid collar around the tea light |
| O4 | Bars | Only where an opening is wider than 12 mm or a part would start in mid-air; no setting changes them. What is too thin to print is cut away |
| O5 | Edge rows | They cut. 2 mm under the picture and 1 mm over it stay solid |
| O6 | Sampling | Each cell averages the picture over its own place |
| O7 | Tea light check | On the pocket: `validateTeaLight` |

Left for a test print: whether the walls over the openings come out clean, how much light bounces around
inside or shines through the wall, and whether a small part on a single bar survives.
