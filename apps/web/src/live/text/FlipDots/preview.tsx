import { FlipDots } from "./FlipDots";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Flip Dots",
  description: "A flip-disc sign that turns over to spell each message, then the time. Sweep across it to flip the discs yourself.",
  size: "wide",
  surface: {
    light: { swatch: "paper", content: ["#14161a"] },
    dark: { swatch: "orange", content: ["#14161a"] },
  },
};

export default function FlipDotsPreview() {
  return <FlipDots />;
}
