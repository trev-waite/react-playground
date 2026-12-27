import type { CardMeta } from "@/lib/types";
import { Curve } from "./Curve";

export const meta: CardMeta = {
  title: "Curve",
  size: "wide",
  description: "A motion verification library for agents. Break a motion or draw one.",
  surface: {
    light: { swatch: "paper", content: ["#2448d8", "#16171b", "#c2410c"] },
    dark: { swatch: "paper", content: ["#2448d8", "#16171b", "#c2410c"] },
  },
  reset: "reset",
};

export default function CurvePreview() {
  return <Curve />;
}
