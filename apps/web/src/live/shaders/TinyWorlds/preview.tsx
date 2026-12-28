import type { CardMeta } from "@/lib/types";
import { TinyWorlds } from "./TinyWorlds";

export const meta: CardMeta = {
  title: "Tiny Worlds",
  size: "wide",
  description:
    "Seven handmade dioramas on a WebGL2 renderer written from scratch, with Blender models and light baked ahead of time. Each world keeps its own look, from neon city to desert.",
  surface: {
    light: { swatch: "night", content: ["#cefbff", "#ffbc76"] },
    dark: { swatch: "night", content: ["#cefbff", "#ffbc76"] },
  },
  reset: "reset",
};

export default function TinyWorldsPreview() {
  return <TinyWorlds />;
}
