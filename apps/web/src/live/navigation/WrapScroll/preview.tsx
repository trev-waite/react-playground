import { WrapScroll } from "./WrapScroll";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Wrap Scroll",
  description: "Scroll past the end to wrap the page around a sphere or box, or fold it into an envelope. Scroll up to unfold it.",
  size: "large",
  surface: {
    light: { swatch: "night", ground: "#000000", content: ["#eeeae1", "#85817a"] },
    dark: { swatch: "night", ground: "#000000", content: ["#eeeae1", "#85817a"] },
  },
  reset: "reset",
};

export default function WrapScrollPreview() {
  return <WrapScroll />;
}
