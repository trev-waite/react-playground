import { DuskGlobe } from "./DuskGlobe";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Dusk Globe",
  description: "One evening’s sky, kept in glass as liquid or as cloud. Turn it and the colors fold, then each drifts back to its own height.",
  size: "large",
  surface: {
    light: { swatch: "paper", ground: "#f4f2ee", content: ["#7d7176", "#35505c"] },
    dark: { swatch: "paper", ground: "#f4f2ee", content: ["#7d7176", "#35505c"] },
  },
};

export default function DuskGlobePreview() {
  return <DuskGlobe />;
}
