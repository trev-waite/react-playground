import { ShatterNotice } from "./ShatterNotice";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Shatter Notice",
  description: "Hold to crack a live notification, or dismiss it to shatter it. Browsers without HTML-in-Canvas get a quiet fade.",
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
