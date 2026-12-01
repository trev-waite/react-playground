import { FlowLines } from "./FlowLines";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Flow Lines",
  description: "Thousands of hairlines drift along a slow, living current. Move across them to comb the flow around your cursor, click to send a ripple through the lines, and press and hold to stop them still.",
  size: "large",
  reset: "replay",
  surface: {
    light: { swatch: "paper", content: ["#1b1c1f"] },
    dark: { swatch: "night", content: ["#e3e5e8"] },
  },
};

export default function FlowLinesPreview() {
  return <FlowLines />;
}
