import type { CardMeta } from "@/lib/types";
import { Curve } from "./Curve";

export const meta: CardMeta = {
  title: "Curve",
  size: "wide",
  description: "Tests how motion feels. Break it or draw it.",
  surface: {
    light: { swatch: "paper", content: ["#2448d8", "#16171b", "#c2410c"] },
    dark: { swatch: "paper", content: ["#2448d8", "#16171b", "#c2410c"] },
  },
  reset: "reset",
};

export default function CurvePreview() {
  return <Curve />;
}
