import { SlitType } from "./SlitType";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Slit Type",
  description: "Words cut into thin slits that shear in on a wave and lock into crisp type, then shear away for the next. Move across them to ripple the slits, tap to change the words, and press and hold to pause.",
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
