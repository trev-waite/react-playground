import { NightDrive } from "./NightDrive";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Night Drive",
  description: "“If you’re not first, you’re last” painted on a night road, passing under you one word at a time. Hold to speed up and drag to steer.",
  size: "wide",
  surface: {
    light: { swatch: "night", content: ["#efeae0", "#e8a33d"] },
    dark: { swatch: "night", content: ["#efeae0", "#e8a33d"] },
  },
};

export default function NightDrivePreview() {
  return <NightDrive />;
}
