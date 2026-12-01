import { SlideRule } from "./SlideRule";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Slide Rule",
  description: "A working slide rule. Set one number with the slide, bring the cursor’s red hairline to a second, and read their product off the scales. Tap a scale to send the cursor there, or use the arrow keys.",
  size: "wide",
  reset: "replay",
  surface: {
    light: { swatch: "green", content: ["#f4eedd", "#07170f"] },
    dark: { swatch: "night", ground: "#1e4434", content: ["#f4eedd", "#f1f5f2"] },
  },
};

export default function SlideRulePreview() {
  return <SlideRule />;
}
