import { DuskGlobe } from "./DuskGlobe";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Dusk Globe",
  description: "One evening’s sky, kept as liquid in glass. Stir it and the colors fold like cloud, then each drifts back to its own height.",
  size: "large",
  surface: {
    light: { swatch: "night", content: ["#f2b78b", "#95a6bc"] },
    dark: { swatch: "night", content: ["#f2b78b", "#95a6bc"] },
  },
};

export default function DuskGlobePreview() {
  return <DuskGlobe />;
}
