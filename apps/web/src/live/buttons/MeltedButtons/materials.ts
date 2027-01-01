import { DISPLAY_FONT } from "@/live/kit/Stage/tone";

const SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';

export type Material = {
  name: string;
  /** Canvas font shorthand, in the button's own units: see `BUTTON`. */
  font: string;
  spacing?: string;
};

/** The shader tells them apart by their place in this list. */
export const MATERIALS: readonly Material[] = [
  { name: "Rubber", font: `800 18px ${SANS}` },
  { name: "Wax", font: `400 27px ${DISPLAY_FONT}` },
  { name: "Steel", font: `700 17px ${SANS}`, spacing: "0.6px" },
  { name: "Velvet", font: `400 25px ${DISPLAY_FONT}` },
  { name: "Oil", font: `800 19px ${SANS}` },
  { name: "Glaze", font: `400 26px ${DISPLAY_FONT}` },
];

/** The button's box in the units the shader works in. The stylesheet scales it. */
export const BUTTON = { width: 124, height: 48 } as const;
/** How far the material runs past the button on every side, in the same units. */
export const OVERHANG = 32;
/** The box the longest name needs, with room around it for the shading at its edges. */
export const LETTERS = { width: 96, height: 32 } as const;
