import type { CardMeta } from "@/lib/types";
import { Ferrofluid } from "./Ferrofluid";

export const meta: CardMeta = {
  title: "Ferrofluid",
  size: "tall",
  description: "Magnetic liquid afloat with no weight in a 5 cm box, at half speed. Tap to send in a magnet and it leaps into spikes; tap again to send it out.",
  surface: {
    light: { swatch: "paper", content: ["#0b0b0d", "#5c616b"] },
    dark: { swatch: "paper", content: ["#0b0b0d", "#5c616b"] },
  },
};

export default function FerrofluidPreview() {
  return <Ferrofluid />;
}
