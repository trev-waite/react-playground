import { AirLab } from "./AirLab";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Air Lab",
  description: "A wind tunnel that solves the air around any shape as you watch. Drop in an STL, then turn the model, follow its vortices and read its drag and downforce.",
  size: "tall",
  surface: {
    light: { swatch: "night", ground: "#111418", content: ["#f4f5f5", "#ff794a"] },
    dark: { swatch: "night", ground: "#111418", content: ["#f4f5f5", "#ff794a"] },
  },
};

export default function AirLabPreview() {
  return <AirLab />;
}
