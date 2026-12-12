import type { CardMeta } from "@/lib/types";
import { WaveTrim } from "./WaveTrim";

export const meta: CardMeta = {
  title: "Wave Trim",
  size: "wide",
  description: "Drag the handles to lift a clip out of the waveform. Press play to hear just the selection.",
  surface: {
    light: { swatch: "paper", content: ["#2448d8", "#16171b", "#858994"] },
    dark: { swatch: "paper", content: ["#2448d8", "#16171b", "#858994"] },
  },
  reset: "reset",
};

export default function WaveTrimPreview() {
  return <WaveTrim />;
}
