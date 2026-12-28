import type { CardMeta } from "@/lib/types";
import { Ferrofluid } from "./Ferrofluid";

export const meta: CardMeta = {
  title: "Ferrofluid",
  size: "tall",
  description: "Black magnetic liquid in a 5 cm box. Tap to bring up a magnet and it leaps into spikes; tap again and they sink.",
  surface: {
    light: { swatch: "paper", content: ["#0b0b0d", "#5c616b"] },
    dark: { swatch: "paper", content: ["#0b0b0d", "#5c616b"] },
  },
};

export default function FerrofluidPreview() {
  return <Ferrofluid />;
}
