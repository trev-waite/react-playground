import { ReorderList } from "./ReorderList";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Reorder List",
  description: "A plain list whose rows have weight. Pick one up and the others part around it. Flick it and it slides several places before it lands.",
  size: "tall",
  surface: {
    light: { swatch: "orange", content: ["#1b120a"] },
    dark: { swatch: "orange", content: ["#fff4e4"] },
  },
  reset: "reset",
};

const ROWS = ["Pick up a row", "The others make room", "Flick it further down", "It slows, then lands", "Nothing bounces"];

export default function ReorderListPreview() {
  return <ReorderList label="A list to reorder" defaultItems={ROWS} />;
}
