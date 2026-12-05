import { DepthScroll } from "./DepthScroll";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Depth Scroll",
  description: "Pages fly toward you and blur away as the next arrives from far off. Scroll inside the frame: past a short dead zone the pages follow you, then settle.",
  size: "large",
  surface: {
    light: { swatch: "night", ground: "#000000", content: ["#f5f5f3", "#ff5f1f"] },
    dark: { swatch: "night", ground: "#000000", content: ["#f5f5f3", "#ff5f1f"] },
  },
};

export default function DepthScrollPreview() {
  return <DepthScroll />;
}
