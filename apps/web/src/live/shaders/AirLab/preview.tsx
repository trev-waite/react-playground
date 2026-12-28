import { AirLab } from "./AirLab";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Air Lab",
  description: "Drop an STL into the wind tunnel. Watch the air move and compare drag and lift as the estimates settle.",
  size: "tall",
  surface: {
    light: { swatch: "night", ground: "#111418", content: ["#f4f5f5", "#ff794a"] },
    dark: { swatch: "night", ground: "#111418", content: ["#f4f5f5", "#ff794a"] },
  },
};

export default function AirLabPreview() {
  return <AirLab />;
}
