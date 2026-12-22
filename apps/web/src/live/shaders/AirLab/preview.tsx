import { AirLab } from "./AirLab";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Air Lab",
  description: "A wind tunnel for any shape. Drop in an STL, and a lattice Boltzmann solver runs the air on your GPU, live. Simple shapes land within about 10% of published drag and lift; treat full cars as a guide.",
  size: "tall",
  surface: {
    light: { swatch: "night", ground: "#111418", content: ["#f4f5f5", "#ff794a"] },
    dark: { swatch: "night", ground: "#111418", content: ["#f4f5f5", "#ff794a"] },
  },
};

export default function AirLabPreview() {
  return <AirLab />;
}
