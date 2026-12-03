import { ContourForm } from "./ContourForm";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Contour Form",
  description: "A slowly turning sculpture drawn only in contour lines. Drag to turn it over, or tap to send a pulse down through it.",
  size: "tall",
  reset: "reset",
  surface: {
    light: { swatch: "blue", ground: "#2448d8", content: ["#f4f6ff"] },
    dark: { swatch: "night", ground: "#2448d8", content: ["#f4f6ff"] },
  },
};

export default function ContourFormPreview() {
  return <ContourForm />;
}
