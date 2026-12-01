import { CinderText } from "./CinderText";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Cinder Text",
  description: "Ink catches on Emily Dickinson’s line about ashes. Each letter chars and crumbles into rising ash, then the line writes itself back. Tap a letter to light it.",
  size: "wide",
  reset: "replay",
  surface: {
    light: { swatch: "paper", ground: "#f3eee4", content: ["#211b16", "#75695c"] },
    dark: { swatch: "night", ground: "#15120f", content: ["#ece4d6", "#9c9184"] },
  },
};

export default function CinderTextPreview() {
  return <CinderText />;
}
