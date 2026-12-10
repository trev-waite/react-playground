import { WrapScroll } from "./WrapScroll";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Wrap Scroll",
  description: "Scroll past the end and the paper page wraps itself into a sphere that falls back and turns above the page beneath. Scroll up to unwrap it.",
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
