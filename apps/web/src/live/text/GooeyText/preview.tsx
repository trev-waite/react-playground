import { GooeyText } from "./GooeyText";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Gooey Text",
  description: "A drop of blue ink types each word, pulling the letters out on bridges of slime. Then it swallows the word and flows on.",
  size: "wide",
  surface: {
    light: { swatch: "paper", content: ["#08090c"] },
    dark: { swatch: "paper", content: ["#08090c"] },
  },
};

export default function GooeyTextPreview() {
  return <GooeyText />;
}
