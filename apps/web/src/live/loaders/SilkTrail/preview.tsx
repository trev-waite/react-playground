import { SilkTrail } from "./SilkTrail";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Silk Trail",
  description: "A loading indicator spun from fine filaments. They gather at one bright point and trail behind it like silk in water.",
  surface: {
    light: { swatch: "blue", content: ["#fff4e4"] },
    dark: { swatch: "blue", content: ["#fff4e4"] },
  },
};

export default function SilkTrailPreview() {
  return (
    <div style={{ color: "#fff4e4" }}>
      <SilkTrail size={144} />
    </div>
  );
}
