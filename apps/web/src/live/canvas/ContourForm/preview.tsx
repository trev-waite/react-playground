import { ContourForm } from "./ContourForm";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Contour Form",
  description: "A slowly turning sculpture drawn only in contour lines, each slice hiding the ones behind it. Drag in any direction to turn it over, and tap to send a pulse rolling down through the form.",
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
