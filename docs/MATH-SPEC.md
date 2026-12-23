# Math spec

The correct behavior of each math routine in `src/lib/`, the sources it comes from, and where
the code deviates. Audited at commit `a322d8a`. D1-D5, D8 and D10 of that audit are fixed; the ids
of the rest are kept. The others wait for a decision (`cairn:pp61`).

Tests: `tests/spec/`. A test marked `test.fail()` asserts the spec for a confirmed deviation
(`Dn` below). It fails today, and Playwright reports it if it starts to pass, so a fix must also
drop the marker. Every other spec test passes and guards behavior that is already right.

## Sources

| Ref | Source |
| --- | --- |
| STL | 3D Systems, *StereoLithography Interface Specification*, October 1989; as reprinted in M. Burns, *Automated Fabrication* (Prentice Hall, 1993), §6.5, <https://www.fabbers.com/tech/STL_Format> |
| LoC | Library of Congress, *STL (STereoLithography) File Format, Binary*, fdd000505, <https://www.loc.gov/preservation/digital/formats/fdd/fdd000505.shtml> |
| 601 | ITU-R BT.601-7 (2011), luma: Y' = 0.299 R' + 0.587 G' + 0.114 B' |
| 709 | ITU-R BT.709-6 (2015), derivation of the luminance signal: Y' = 0.2126 R' + 0.7152 G' + 0.0722 B' |
| sRGB | IEC 61966-2-1:1999: sRGB uses the BT.709 primaries and D65 white |
| FE | W3C, *Filter Effects Module Level 1*, §13.1.1 `grayscale`: weights 0.2126, 0.7152, 0.0722 |
| PD | T. Porter, T. Duff, "Compositing Digital Images", SIGGRAPH 1984 |
| CC4 | W3C, *CSS Color Module Level 4*, §13.4 "Interpolating with Alpha": premultiply, interpolate, divide by the interpolated alpha |
| HTML | WHATWG HTML Standard, canvas section "Premultiplied alpha and the 2D rendering context"; `getImageData` returns non-premultiplied RGBA |
| NR | W. Press et al., *Numerical Recipes*, 3rd ed. (2007), §3.6, bilinear interpolation (eq. 3.6.5) |
| PMP | M. Botsch et al., *Polygon Mesh Processing* (2010), mesh topology: a closed oriented 2-manifold uses each edge in two faces, in opposite directions (section number not checked) |
| DT | Divergence theorem: the volume of a closed, outward-oriented triangle mesh is the sum of signed tetrahedra (a, b, c, origin), det[a b c] / 6 |

## Spec by routine

### `src/lib/image-processor.ts`

| Routine | Spec | Code |
| --- | --- | --- |
| `samplePixel`, `isDark` | Luma of sRGB pixels uses the BT.709 weights [709, sRGB, FE]. A pixel is dark when alpha >= 128 and luma < threshold (app rule). At equality the luma's own rounding decides, the same for every pixel of that color: #808080 computes to just under 128 and is dark there. | BT.601 weights: **D9** |
| `sampleBilinear` | Bilinear weights (1-dx)(1-dy), dx(1-dy), (1-dx)dy, dx dy [NR]. With alpha, interpolate premultiplied color, then divide by the interpolated alpha [CC4, PD]; canvas data is non-premultiplied [HTML]. | Matches. What is averaged is alpha * (threshold - luma) and alpha - 128, the distances to the two limits: the same decision except where a blend lands exactly on a limit, and samples that agree can't be rounded to the other side |
| `sampleSupersampled` | Mean of the five taps (app rule). Same alpha rule as above. | Matches |
| `buildRadialMask` | Cell (row, col) samples angle (col + 0.5) * 2π / columns and radius maxRadius * (rows - 1 - row) / (rows - 1), around the image center ((w - 1) / 2, (h - 1) / 2). | Matches. See O1, O2, O5 |
| `processImage` checks | "No dark content" is judged on the pixels, and on what the mask samples of them without the two rows that are always solid (O5). "All dark" is judged on the whole image, because an all-dark disc still makes a lamp (app rule). | Matches. Dark content only under a pillar passes and cuts nothing |
| `getMaskResolution` | clamp(round(12 * angularResolution), 240, 720) (app rule). | Matches. See O4 |

### `src/lib/stl-generator.ts`

| Routine | Spec | Code |
| --- | --- | --- |
| `generateSTL` | 80-byte header, uint32 LE facet count, then per facet: normal, three vertices (12 float32 LE), uint16 attribute = 0 [LoC, STL]. File size 84 + 50n. | Matches |
| `calculateNormal` | Unit normal by the right-hand rule from the vertex order [STL]. | Matches |
| `generateGeometry` facet orientation | Each normal points out of the material, and the vertices run counterclockwise seen from outside [STL]. Equivalently, every edge is used by its two facets in opposite directions [PMP] and the signed volume is positive [DT]. | Matches |
| `generateGeometry` topology | Each triangle shares two vertices with each neighbor (vertex-to-vertex rule) [STL]; so every edge is used by exactly two facets. | Matches for a solid wall (also 240 x 240) and for separate holes. Holes that touch at a corner: **D11** |
| `polarToCartesian` placement | All vertex coordinates positive and nonzero (all-positive octant) [STL]. | Centered on the origin: **D6** |
| `formatStlNumber`, `generateAsciiSTL` | `solid` ... `facet normal` / `outer loop` / 3 x `vertex` / `endloop` / `endfacet` ... `endsolid` [STL]. Numbers in E form, for example `1.23456E+789` [STL]. | Structure matches. Fixed-point numbers: **D7** |
| `interpolateRadius` | No source defines the dome profile. | See O3 |

## Deviations

Each was confirmed by running the input shown; the test named runs the same input. Basis: **source** (a cited rule), **1989** (the letter of the 1989 STL spec, which most current readers relax), **derived** (follows from the sources but no source mandates it for this use), **app** (the code's own contract).

| Id | Basis | Where | Spec says | Code does | Input that shows it | Test |
| --- | --- | --- | --- | --- | --- | --- |
| D6 | 1989 | `polarToCartesian`, `centerBottom` | All coordinates positive and nonzero [STL] | Centered on the origin; the base sits at z = 0 | Default params: minimum coordinate -30 | D6 |
| D7 | 1989 | `formatStlNumber` | ASCII numbers in E form, `1.23456E+789` [STL] | Fixed-point with trailing zeros cut: `0`, `30`, `1.6`; `toFixed(6)` also limits ASCII to 1e-6, coarser than float32 for small values | Default params, `format: 'ascii'` | D7 |
| D9 | derived | `samplePixel` | sRGB luma uses BT.709 weights [709, sRGB, FE] | BT.601 weights (0.299, 0.587, 0.114) | Pure green (0, 255, 0): code 149.7, spec 182.4. At threshold 160 with a left-green, right-black image, the code reads green as dark and throws "Image is all black"; spec reads it as light | D9 |
| D11 | source | `generateGeometry`, hole faces | Every edge is used by exactly two facets [STL, PMP] | Two holes that touch only at a corner leave one radial edge used by four facets: the two solid cells there meet in a line | 12 x 12 mask, 3 pillars, holes at row 4 column 1 and row 5 column 2: one edge used four times | D11 |

Severity: D6 and D7 break the letter of the 1989 spec that most current readers relax; whether to
follow it is the owner's call. D9 rests on the image being sRGB, whose primaries are BT.709's; BT.601
weights are also common (JPEG/JFIF), so it is the owner's call too. D11 needs two holes, or two solid
parts, that touch only at a corner. A disc, a square, a rotated square, a star and a thin diagonal
line at default settings had none; what slicers do with it was not checked. The fix is to fill one of
the touching cells or to open one, which changes the cut pattern, so it needs a choice.

## Open decisions (not deviations)

No primary source fixes these; they need the owner's intent before a spec can be written.

| Id | Topic | Today | Question |
| --- | --- | --- | --- |
| O1 | Image radius to wall height | Linear: image center at the wall bottom, image edge at the wall top (`docs/README.md` "Mapping") | Should the projected image be undistorted on a target plane? For a point light at height h on the axis, a hole at (R, z) lands on the plane z = 0 at radius R h / (h - z) (similar triangles), which is not linear in z. |
| O2 | Mirroring | Image y points down; mesh angles run counterclockwise seen from +z, so the image's clockwise is the mesh's counterclockwise | Which way is the lamp used (light above, image on the table; or flipped, image on the ceiling)? That decides whether the projection reads mirrored. |
| O3 | Dome profile and shell | Outer and inner domes are quarter-cosine blends (`interpolateRadius`), not offset curves; `domeShellThickness` holds only at the top. Default params: at z = 30.6 the solid ring runs from the pocket (19.4) to the outer dome (29.6), about 10 mm. | Is the solid collar around the tea light intended, or should the dome be a shell of `wallThickness`? |
| O4 | Parameter wiring | `pillarCount` reads the angular-resolution slider (`getGeometryParams` in `src/main.ts`); slider values 12-20 all give a 240 mask | Should pillars have their own input? |
| O5 | Row sample position | Rows sample at radius maxRadius (rows - 1 - row) / (rows - 1); the wall cell for that row spans [row, row + 1] / rows of the height. Columns sample cell centers. Offset at most 0.25 px. Rows 0 and rows - 1 are always solid (`isSolid`), so the image's outer ring and center never cut, and the bottom-row cap in `generateGeometry` never runs. | The offset is below the sampler's resolution. Should the edge rows be able to cut? |
| O6 | Sampling footprint | Taps spread ±0.35 px; at the rim, 240 columns sit about 3.1 px apart, so features thinner than the gap between taps can vanish | Should each cell average over its own footprint? |
| O7 | Validation | `validateGeometryParams` checks tea light radius + wall < dome radius, without the clearance, so the pocket can be wider than the inner wall (dome 60, wall 1.6, tea light 56.6: pocket 28.7 > inner 28.4) | Should validation use the pocket radius? |
