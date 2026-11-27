import { DetentDial } from "./DetentDial";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Detent Dial",
  size: "small",
  description: "A machined volume knob with half-step detents and spring-loaded stops. Tap the knob face to set it, turn it, or fling it to coast. Arrow keys work too.",
  surface: {
    light: { swatch: "paper", content: ["#929497", "#000000"] },
    dark: { swatch: "night", content: ["#929497", "#ffffff"] },
  },
  reset: "reset",
};

export default function DetentDialPreview() {
  return <DetentDial />;
}
