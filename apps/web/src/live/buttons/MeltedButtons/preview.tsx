import { MeltedButtons } from "./MeltedButtons";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Melted Buttons",
  description: "Six materials that thin out into the page, with each name molded, pressed, cut or painted into the surface.",
  surface: {
    light: { swatch: "paper", content: ["#1b1e25", "#5c0910", "#3c4048", "#220e3d", "#06332f"] },
    dark: { swatch: "paper", content: ["#1b1e25", "#5c0910", "#3c4048", "#220e3d", "#06332f"] },
  },
};

export default function MeltedButtonsPreview() {
  return <MeltedButtons />;
}
