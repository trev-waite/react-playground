import { FocusPull } from "./FocusPull";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Focus Pull",
  description: "Gandalf’s words to Frodo on a tilted page, shot with a shallow depth of field. Point at a line to pull it into focus.",
  size: "wide",
  surface: {
    light: { swatch: "paper", content: ["#000000", "#2563eb"] },
    dark: { swatch: "night", content: ["#ffffff", "#60a5fa"] },
  },
  reset: "replay",
};

export default function FocusPullPreview() {
  return <FocusPull />;
}
