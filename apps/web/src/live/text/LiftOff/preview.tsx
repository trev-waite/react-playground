import { LiftOff } from "./LiftOff";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Lift Off",
  description: "Lao Tzu’s line about nature’s pace. Move across it and each letter peels off the page and dissolves. Tap to peel the whole line.",
  size: "wide",
  surface: {
    light: { swatch: "night", content: ["#eef0f6"] },
    dark: { swatch: "night", content: ["#eef0f6"] },
  },
  reset: "replay",
};

export default function LiftOffPreview() {
  return <LiftOff />;
}
