import type { CardMeta } from "@/lib/types";
import { MeasuredBoxes } from "./MeasuredBoxes";

export const meta: CardMeta = {
  title: "Measured Boxes",
  size: "tall",
  description:
    "A black hole, a drop of ferrofluid, a flock of starlings, and an iceberg, each in a box with its true size on the edges. Drag to turn it; tap to set something off.",
  surface: {
    light: { swatch: "night", content: ["#ffb873", "#dfe6f5"] },
    dark: { swatch: "night", content: ["#ffb873", "#dfe6f5"] },
  },
};

export default function MeasuredBoxesPreview() {
  return <MeasuredBoxes />;
}
