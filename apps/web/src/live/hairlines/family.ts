import type { FamilyMeta } from "@/lib/types";

export const meta: FamilyMeta = {
  title: "Hairline Loaders",
  description: "Three loading marks drawn in single hairlines: a wave through a row of lines, a ring of ticks, and a turning wire sphere. Tap one to finish loading; it settles into its finished mark and turns green, then turns back to black and starts again.",
  size: "small",
  surface: {
    light: { swatch: "paper", content: ["#111111", "#15803d"] },
    dark: { swatch: "paper", content: ["#111111", "#15803d"] },
  },
};
