import { DayRange } from "./DayRange";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Day Range",
  size: "tall",
  description: "Drag across a month and your days pour into one blue shape. It flows round the end of each week, and you can pick up either end again.",
  surface: {
    light: { swatch: "paper", content: ["#000000", "#2448d8"] },
    dark: { swatch: "night", content: ["#ffffff", "#4f6bc8"] },
  },
  reset: "reset",
};

export default function DayRangePreview() {
  return <DayRange />;
}
