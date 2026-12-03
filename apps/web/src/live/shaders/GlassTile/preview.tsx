import { GlassTile } from "./GlassTile";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Glass Tile",
  description: "A thick tile of glass that magnifies the dots beneath it. Swing it by a corner, or throw it against the edges.",
  size: "wide",
  surface: {
    light: { swatch: "blue", ground: "#2448d8", content: ["#ffffff"] },
    dark: { swatch: "night", ground: "#2448d8", content: ["#ffffff"] },
  },
  reset: "reset",
};

export default function GlassTilePreview() {
  return <GlassTile />;
}
