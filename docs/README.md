# Shadecaster

Turn a silhouette into a lamp you can 3D print. With an LED tea light in it, the lamp throws the picture
on the table around it. It runs in your browser and gives you an STL file.

**LED tea lights only, never a wax candle.** The lamp is plastic and close to the light, and PLA can go
soft from about 55 °C.

## Use

- Upload a silhouette image (PNG/JPEG/WebP). Its dark parts become light.
- Choose how the picture lies on the table, and the size of your tea light. The preview shows the light on
  the table, seen from above.
- Download the STL (binary default, ASCII optional). Both hold the same mesh. The lamp starts 0.01 mm
  from the origin on every axis; it isn't centered on it.
- Print it, stand it on the table and lay the tea light in the top, face down.

## Mapping

The picture lands on the table the right way round and not stretched. Used once, it is 240 mm across; the
lamp stands in the middle of it, and the middle 65 mm is missing. That suits patterns and wreaths. Used
four times, it is 76 mm wide on each side of the lamp, with its feet outward, and nothing is missing. The
page uses the middle square of the image, and once around the lamp only the circle in that square.

[MATH-SPEC.md](./MATH-SPEC.md) has the sizes and the math.

## Development

```bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview
```

### Testing

```bash
# Run lint, typecheck, build and the E2E tests, as CI does
scripts/check

# Or run checks individually
npm run lint
npm run typecheck
npm run build
npm run test:e2e
```

### Tools

```bash
# Basic diff
npm run tools:stl-diff -- tmp/file-a.stl tmp/file-b.stl

# Print bad edges and limit output
npm run tools:stl-diff -- tmp/file-a.stl tmp/file-b.stl --list-bad --limit 50
```

For detailed testing documentation, see [TESTING.md](./TESTING.md).

## Parameters

- Picture on the table: once, or four small ones around the lamp.
- Threshold: colors darker than the threshold are cut. Brightness is sRGB luma (BT.709 weights): pure
  green reads 182 of 255, red 54 and blue 18. Until December 2026 they read 150, 76 and 29. Greens now
  read lighter, and reds and blues darker, so a color image can need another threshold for the same cut.
  When no opening is left, the page says what to change instead of offering the file.
- Tea light diameter + depth: of the body, without the flame. The pocket is 2 mm wider, and 4 mm of the
  body stands out of it.

The rest of the lamp is fixed: 131 mm wide, and 104 mm high with the default tea light. Bars, about
1.2 mm wide, go where an opening is wider than 12 mm and under parts that would start in mid-air. Parts of
the picture too thin to print, under two printed lines, are cut away. A gently rising edge may move by up
to 1.5 mm on the table to save a bar.

## Printing

- 0.4mm nozzle, 0.2mm layer height
- Standing on its foot, without supports
- Dark, opaque filament
