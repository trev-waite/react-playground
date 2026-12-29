import type { CardMeta } from "@/lib/types";
import { F1Aero } from "./F1Aero";

export const meta: CardMeta = {
  title: "F1 Aero",
  size: "large",
  description:
    "A 2026 Formula 1 car in moving air. Set it up, open the engine, or drive Silverstone.",
  surface: {
    light: { swatch: "night", ground: "#0d1013", content: ["#f4f5f5", "#36c4ff"] },
    dark: { swatch: "night", ground: "#0d1013", content: ["#f4f5f5", "#36c4ff"] },
  },
};

export default function F1AeroPreview() {
  return <F1Aero />;
}
