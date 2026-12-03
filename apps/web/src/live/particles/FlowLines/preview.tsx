import { FlowLines } from "./FlowLines";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Flow Lines",
  description: "Thousands of hairlines drift along a slow current. Move to comb the flow, click to send a ripple, or hold to stop them still.",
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
