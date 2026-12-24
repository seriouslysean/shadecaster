# Shadecaster

Browser-based shadow lamp STL generator.

## Use

- Upload a silhouette image (PNG/JPEG/WebP).
- Adjust parameters.
- Download the STL (binary default, ASCII optional). Both hold the same mesh. The lamp starts 0.01 mm
  from the origin on every axis; it isn't centered on it.

## Mapping

Image center maps to the base. Image edge maps to the top opening where the light mounts (facing downward).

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

- Dome diameter + height
- Wall thickness + height
- Angles + threshold: colors darker than the threshold are cut. Brightness is sRGB luma (BT.709
  weights): pure green reads 182 of 255, red 54 and blue 18. Until December 2026 they read 150, 76
  and 29. Greens now read lighter, and reds and blues darker, so a color image can need another
  threshold for the same cut. The angles also set how many bars hold the lamp. When these would leave
  no opening at all, the page says what to change instead of offering the file.
- Tea light diameter + depth

## Printing

- 0.4mm nozzle, 0.2mm layer height
- 3-4 walls, 15-20% infill
- Dark, opaque filament
