import type { CardMeta } from "@/lib/types";
import { Murmuration } from "./Murmuration";

export const meta: CardMeta = {
  title: "Murmuration",
  size: "tall",
  description: "Thousands of starlings in a 200 m box, each minding its nearest seven and drawn three times life size. Tap to send a falcon through.",
  surface: {
    light: { swatch: "paper", ground: "#9b8fa6", content: ["#1f1b29"] },
    dark: { swatch: "paper", ground: "#9b8fa6", content: ["#1f1b29"] },
  },
};

export default function MurmurationPreview() {
  return <Murmuration />;
}
