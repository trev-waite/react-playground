import { LiftOff } from "./LiftOff";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Lift Off",
  description: "A Lao Tzu line whose letters peel off the page and dissolve as you move across it. Tap to peel the whole line.",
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
