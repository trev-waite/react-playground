
export const LAYERS = 11;
export const BASE_LEVEL = 0.16;
export const LEVEL_STEP = 0.074;
export const LIFT = 0.0135;
export const HEIGHTMAP_SCALE = 1 / 2;

export const EXTENT = 1 + LIFT * LAYERS + 0.02;

export function levelOf(layer: number): number {
  return BASE_LEVEL + layer * LEVEL_STEP;
}

export const HORIZON = 0.6;

export function nearness(y: number): number {
  return (y + HORIZON) / (1 + HORIZON);
}
