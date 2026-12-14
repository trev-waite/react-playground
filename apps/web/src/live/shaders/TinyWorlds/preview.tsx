import type { CardMeta } from "@/lib/types";
import { TinyWorlds } from "./TinyWorlds";

export const meta: CardMeta = {
  title: "Tiny Worlds",
  size: "wide",
  description:
    "Drag to orbit. Tap to zoom. Walk with WASD or the touch pad. Pick a ride in Meridian (1–3), fly Survey’s skiff or shoot hoops in Halftone.",
  surface: {
    light: { swatch: "night", content: ["#cefbff", "#ffbc76"] },
    dark: { swatch: "night", content: ["#cefbff", "#ffbc76"] },
  },
  reset: "reset",
};

export default function TinyWorldsPreview() {
  return <TinyWorlds />;
}
