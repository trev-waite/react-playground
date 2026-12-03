import { SlitType } from "./SlitType";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Slit Type",
  description: "Words cut into thin slits that shear into place, then away. Move to ripple them, tap for the next, or hold to pause.",
  size: "tall",
  reset: "replay",
  surface: {
    light: { swatch: "night", ground: "#0b0b0c", content: ["#f4f1ea", "#e8a33d"] },
    dark: { swatch: "night", ground: "#0b0b0c", content: ["#f4f1ea", "#e8a33d"] },
  },
};

export default function SlitTypePreview() {
  return <SlitType />;
}
