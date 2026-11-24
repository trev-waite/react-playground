import { DetentDial } from "./DetentDial";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Detent Dial",
  size: "small",
  description: "A machined volume knob that clicks at every half step. Turn it, fling it to coast, or push against its spring-loaded stops. Arrow keys work too.",
  surface: {
    light: { swatch: "paper", content: ["#929497", "#000000"] },
    dark: { swatch: "night", content: ["#929497", "#ffffff"] },
  },
  reset: "reset",
};

export default function DetentDialPreview() {
  return <DetentDial />;
}
