// The lamp in mm, around the z axis with its foot on the table (z = 0), and how its light falls:
// docs/MATH-SPEC.md, "The lamp".

export const FOOT_RADIUS = 30; // to the middle of the wall
export const LEAN = 0.85; // how far the wall leans out per mm of height: 40 degrees
export const WALL_THICKNESS = 1.2;
export const LIGHT_HEIGHT = 85;
export const PICTURE_RADIUS = 120; // on the table

const FOOT_HEIGHT = 2; // solid, under the picture
const RIM_HEIGHT = 1; // solid, between the picture and the widest point

// The height at which the wall is cut to light the table at `radius`. `offset` is how far the surface
// lies outside the middle of the wall: the cut follows the ray, so each surface has its own height.
export const cutHeight = (radius: number, offset = 0): number =>
  (radius - FOOT_RADIUS - offset) / (LEAN + radius / LIGHT_HEIGHT);

export const wallRadius = (height: number, offset = 0): number =>
  FOOT_RADIUS + offset + LEAN * height;

// The widest point, where the wall ends and the lamp narrows toward the tea light.
export const RIM_TOP = cutHeight(PICTURE_RADIUS) + RIM_HEIGHT;
export const WIDEST_RADIUS = wallRadius(RIM_TOP);

// The other way round: where the light through the middle of the wall at `height` lands.
const landingRadius = (height: number): number =>
  (LIGHT_HEIGHT * wallRadius(height)) / (LIGHT_HEIGHT - height);

// The table inside this radius stays dark: the lamp stands there.
export const DARK_RADIUS = landingRadius(FOOT_HEIGHT);

// Where on the table row `row` of the openings begins. The rows are rings of equal width; row 0 is the
// innermost, just above the foot. A fraction is a place inside the row.
export const rowRadius = (row: number, rows: number): number =>
  DARK_RADIUS + ((PICTURE_RADIUS - DARK_RADIUS) * row) / rows;
