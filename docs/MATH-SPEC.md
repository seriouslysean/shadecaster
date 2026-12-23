# Math spec

The correct behavior of each math routine in `src/lib/`, the sources it comes from, and where
the code deviates. Audited at commit `a322d8a`.

Tests: `tests/spec/`. `Dn` in a test's name is the deviation of that audit it guards against. A new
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
| NR | W. Press et al., *Numerical Recipes*, 3rd ed. (2007), §3.6, bilinear interpolation (eq. 3.6.5) |
| PMP | M. Botsch et al., *Polygon Mesh Processing* (2010), mesh topology: a closed oriented 2-manifold uses each edge in two faces, in opposite directions (section number not checked) |
| DT | Divergence theorem: the volume of a closed, outward-oriented triangle mesh is the sum of signed tetrahedra (a, b, c, origin), det[a b c] / 6 |

## Spec by routine

### `src/lib/image-processor.ts`

| Routine | Spec | Code |
| --- | --- | --- |
| `samplePixel`, `isDark` | Luma of sRGB pixels uses the BT.709 weights [709, sRGB, FE]. A pixel is dark when alpha >= 128 and luma < threshold (app rule). A gray's luma is that gray, so a gray equal to the threshold is light. | Matches. The weights are whole numbers over 10,000: as fractions they round, and white comes out just under 255 |
| `sampleBilinear` | Bilinear weights (1-dx)(1-dy), dx(1-dy), (1-dx)dy, dx dy [NR]. With alpha, interpolate premultiplied color, then divide by the interpolated alpha [CC4, PD]; canvas data is non-premultiplied [HTML]. | Matches. What is averaged is alpha * (threshold - luma) and alpha - 128, the distances to the two limits: the same decision except where a blend lands exactly on a limit, and samples that agree can't be rounded to the other side |
| `sampleSupersampled` | Mean of the five taps (app rule). Same alpha rule as above. | Matches |
| `buildRadialMask` | Cell (row, col) samples angle (col + 0.5) * 2π / columns and radius maxRadius * (rows - 1 - row) / (rows - 1), around the image center ((w - 1) / 2, (h - 1) / 2). | Matches. See O1, O2, O5 |
| `processImage` checks | Refused when no pixel is dark, and when nothing dark reaches the mask outside the two rows that are always solid (O5). "All dark" is judged on the whole image, because an all-dark disc still makes a lamp (app rule). | Matches |
| `getMaskResolution` | clamp(round(12 * angularResolution), 240, 720) (app rule). | Matches. See O4 |

### `src/lib/stl-generator.ts`

| Routine | Spec | Code |
| --- | --- | --- |
| `generateSTL` | 80-byte header, uint32 LE facet count, then per facet: normal, three vertices (12 float32 LE), uint16 attribute = 0 [LoC, STL]. File size 84 + 50n. | Matches |
| `calculateNormal` | Unit normal by the right-hand rule from the vertex order [STL]. | Matches |
| `generateGeometry` facet orientation | Each normal points out of the material, and the vertices run counterclockwise seen from outside [STL]. Equivalently, every edge is used by its two facets in opposite directions [PMP] and the signed volume is positive [DT]. | Matches |
| `generateGeometry` topology | Each triangle shares two vertices with each neighbor (vertex-to-vertex rule) [STL]; so every edge is used by exactly two facets. | Matches. Two holes that touch only at a corner would share an edge between four facets, so `separateTouchingHoles` closes the lower of the two cells (app rule). The solid cells that met there are then joined by a whole cell |
| `toFacet` placement | All vertex coordinates positive and nonzero (all-positive octant) [STL]. | Matches. `generateGeometry` builds around the z axis, on z = 0; the export moves the lamp so that its lowest x, y and z are 0.01 mm |
| `formatStlNumber`, `generateAsciiSTL` | `solid` ... `facet normal` / `outer loop` / 3 x `vertex` / `endloop` / `endfacet` ... `endsolid` [STL]. Numbers in E form, for example `1.23456E+789` [STL]. | Matches. Nine significant digits, so every number reads back as the float32 in the binary file |
| `explainNoOpenings` | The page offers a lamp only when at least one cell is cut after the pillars, the two solid rows and the corner rule (app rule). `exportSTL` doesn't check it: a solid wall is a valid mesh. | Matches. The mesh is built from the same `findHoles`. At the default sizes the pillars fill the wall from 108 angles up (O4) |
| `interpolateRadius` | No source defines the dome profile. | See O3 |

## Deviations

None open. D1 to D11 of the audit are fixed.

## Open decisions (not deviations)

No primary source fixes these; they need the owner's intent before a spec can be written.

| Id | Topic | Today | Question |
| --- | --- | --- | --- |
| O1 | Image radius to wall height | Linear: image center at the wall bottom, image edge at the wall top (`docs/README.md` "Mapping") | Should the projected image be undistorted on a target plane? For a point light at height h on the axis, a hole at (R, z) lands on the plane z = 0 at radius R h / (h - z) (similar triangles), which is not linear in z. |
| O2 | Mirroring | Image y points down; mesh angles run counterclockwise seen from +z, so the image's clockwise is the mesh's counterclockwise | Which way is the lamp used (light above, image on the table; or flipped, image on the ceiling)? That decides whether the projection reads mirrored. |
| O3 | Dome profile and shell | Outer and inner domes are quarter-cosine blends (`interpolateRadius`), not offset curves; `domeShellThickness` holds only at the top. Default params: at z = 30.6 the solid ring runs from the pocket (19.4) to the outer dome (29.6), about 10 mm. | Is the solid collar around the tea light intended, or should the dome be a shell of `wallThickness`? |
| O4 | Parameter wiring | `pillarCount` reads the angular-resolution slider (`getGeometryParams` in `src/main.ts`); slider values 12-20 all give a 240 mask | Should pillars have their own input? |
| O5 | Row sample position | Rows sample at radius maxRadius (rows - 1 - row) / (rows - 1); the wall cell for that row spans [row, row + 1] / rows of the height. Columns sample cell centers. Offset at most 0.25 px. Rows 0 and rows - 1 are always solid (`findHoles`), so the image's outer ring and center never cut, and the bottom-row cap in `generateGeometry` never runs. | The offset is below the sampler's resolution. Should the edge rows be able to cut? |
| O6 | Sampling footprint | Taps spread ±0.35 px; at the rim, 240 columns sit about 3.1 px apart, so features thinner than the gap between taps can vanish | Should each cell average over its own footprint? |
| O7 | Validation | `validateGeometryParams` checks tea light radius + wall < dome radius, without the clearance, so the pocket can be wider than the inner wall (dome 60, wall 1.6, tea light 56.6: pocket 28.7 > inner 28.4) | Should validation use the pocket radius? |
