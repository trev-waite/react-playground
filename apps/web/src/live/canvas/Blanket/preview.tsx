import { Blanket } from "./Blanket";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Blanket",
  description: "A soft blanket of simulated cloth. Pick it up anywhere and it drapes after your pointer, changing color with the way it moves.",
  size: "wide",
  surface: {
    light: { swatch: "paper", content: ["#d9603d"] },
    dark: { swatch: "night", content: ["#d9603d"] },
  },
  reset: "reset",
};

export default function BlanketPreview() {
  return <Blanket />;
}
