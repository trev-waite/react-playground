import { Orbs } from "./Orbs";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Orbs",
  description: "Two dark orbs, drawn only by the light along their edges. Drag one into the other to merge them, or throw them to bounce.",
  size: "small",
  surface: {
    light: { swatch: "night", content: ["#e8e8e8"] },
    dark: { swatch: "night", content: ["#e8e8e8"] },
  },
  reset: "reset",
};

export default function OrbsPreview() {
  return <Orbs />;
}
