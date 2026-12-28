import type { CardMeta } from "@/lib/types";
import { Iceberg } from "./Iceberg";

export const meta: CardMeta = {
  title: "Iceberg",
  size: "tall",
  description: "A kilometre of polar sea with an iceberg in it, nine tenths under. Tap to break off a piece and it rolls to a new balance, eight times faster than life.",
  surface: {
    light: { swatch: "night", ground: "#354856", content: ["#ffffff"] },
    dark: { swatch: "night", ground: "#354856", content: ["#ffffff"] },
  },
};

export default function IcebergPreview() {
  return <Iceberg />;
}
