import type { CardMeta } from "@/lib/types";
import { TimeFold } from "./TimeFold";

export const meta: CardMeta = {
  title: "Time Fold",
  size: "large",
  description: "Drag to compare three cities in 15-minute steps. Tap an hour to center it.",
  surface: {
    light: { swatch: "night", content: ["#ffffff", "#ffac52", "#858fa7"] },
    dark: { swatch: "night", content: ["#ffffff", "#ffac52", "#858fa7"] },
  },
  reset: "reset",
};

export default function TimeFoldPreview() {
  return <TimeFold />;
}
