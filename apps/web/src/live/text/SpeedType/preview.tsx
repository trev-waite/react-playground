import { SpeedType } from "./SpeedType";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Speed Type",
  description: "A racing line set in striped italic letters that pull away and brake back into place. Tap for a lap, or sweep across to push them.",
  size: "tall",
  reset: "replay",
  surface: {
    light: { swatch: "paper", content: ["#141414", "#e4570f"] },
    dark: { swatch: "paper", content: ["#141414", "#e4570f"] },
  },
};

export default function SpeedTypePreview() {
  return <SpeedType />;
}
