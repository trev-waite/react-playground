import type { CardMeta } from "@/lib/types";
import { BlackBox } from "./BlackBox";

export const meta: CardMeta = {
  title: "Black Box",
  size: "tall",
  description: "A black hole in a box as wide as Neptune’s orbit, bending the box that measures it. Drag to turn it; tap to drop in a star.",
  surface: {
    light: { swatch: "night", content: ["#ffb873", "#dfe6f5"] },
    dark: { swatch: "night", content: ["#ffb873", "#dfe6f5"] },
  },
};

export default function BlackBoxPreview() {
  return <BlackBox />;
}
