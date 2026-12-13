import type { CardMeta } from "@/lib/types";
import { TinyWorlds } from "./TinyWorlds";

export const meta: CardMeta = {
  title: "Tiny Worlds",
  size: "wide",
  description: "Drag to orbit. Tap to zoom. In Meridian, pick a ride (1–3), steer with a drag or WASD, and hold Shift to boost.",
  surface: {
    light: { swatch: "night", content: ["#cefbff", "#ffbc76"] },
    dark: { swatch: "night", content: ["#cefbff", "#ffbc76"] },
  },
  reset: "reset",
};

export default function TinyWorldsPreview() {
  return <TinyWorlds />;
}
