import { PullSheet } from "./PullSheet";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Pull Sheet",
  description: "A bottom sheet that rests at a peek, halfway, or full. Drag or flick the grip; past halfway the page steps back.",
  size: "tall",
  surface: {
    light: { swatch: "blue", ground: "#2448d8", content: ["#ffffff"] },
    dark: { swatch: "night", ground: "#2448d8", content: ["#ffffff"] },
  },
  reset: "reset",
};

export default function PullSheetPreview() {
  return <PullSheet />;
}
