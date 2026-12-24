import { SilkRibbon } from "./SilkRibbon";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Silk Ribbon",
  description: "A ribbon of loose filaments that streams behind your pointer and turns over itself in the air. Fling it to let it fly, or tap to send a twirl down it.",
  size: "wide",
  surface: {
    light: { swatch: "green", content: ["#fff4e4"] },
    dark: { swatch: "green", content: ["#fff4e4"] },
  },
};

export default function SilkRibbonPreview() {
  return <SilkRibbon />;
}
