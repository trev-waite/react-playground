import { ShatterNotice } from "./ShatterNotice";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Shatter Notice",
  description: "Hold to crack a live notification, or dismiss it to shatter it. The shatter needs Chrome on Mac. Safari and other browsers get a quiet fade.",
  size: "small",
  reset: "replay",
  surface: {
    light: { swatch: "paper", content: ["#000000", "#6b6b6b", "#2563eb"] },
    dark: { swatch: "night", content: ["#ffffff", "#9a9a9a", "#60a5fa"] },
  },
};

export default function ShatterNoticePreview() {
  return <ShatterNotice />;
}
