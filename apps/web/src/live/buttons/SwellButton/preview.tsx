import { SwellButton } from "./SwellButton";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Swell Button",
  description: "Press it and ink floods out from your finger until the button is blue, then drains back into the next words.",
  surface: {
    light: { swatch: "paper", content: ["#2448d8"] },
    dark: { swatch: "paper", content: ["#2448d8"] },
  },
  reset: "reset",
};

export default function SwellButtonPreview() {
  return <SwellButton />;
}
