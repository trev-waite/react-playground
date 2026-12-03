import { RakingLight } from "./RakingLight";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Raking Light",
  description: "A word pressed into paper with no ink, lit by a low lamp that follows your pointer.",
  surface: {
    light: { swatch: "paper", content: ["#000000"] },
    dark: { swatch: "night", content: ["#ffffff"] },
  },
  reset: "replay",
};

export default function RakingLightPreview() {
  return <RakingLight />;
}
