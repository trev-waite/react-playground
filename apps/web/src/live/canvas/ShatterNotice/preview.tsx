import { ShatterNotice } from "./ShatterNotice";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Shatter Notice",
  description: "A live notification drawn into a canvas with HTML-in-Canvas. Hold the notice to see it crack, or dismiss it to send the pieces tumbling. In browsers without the API, the notice fades.",
  size: "small",
  reset: "replay",
  surface: {
    light: { swatch: "paper", content: ["#0f1a24", "#4a5560", "#0f766e"] },
    dark: { swatch: "night", content: ["#e8edf1", "#a3adb6", "#2dd4bf"] },
  },
};

export default function ShatterNoticePreview() {
  return <ShatterNotice />;
}
