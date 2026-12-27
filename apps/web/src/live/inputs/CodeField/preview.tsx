import { CodeField } from "./CodeField";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Code Field",
  description: "A six-digit sign-in code, standing on six lines. A wrong code turns red, shakes, and drops through the floor, and a right one folds the lines into a tick.",
  size: "wide",
  surface: {
    light: { swatch: "night", content: ["#ffffff", "#45b47d", "#ff4d42"] },
    dark: { swatch: "night", content: ["#ffffff", "#45b47d", "#ff4d42"] },
  },
  reset: "reset",
};

const RIGHT = "248061";
const MESSAGES = {
  asking: `Try ${RIGHT}, or any other six digits.`,
  wrong: `Not that one. Try ${RIGHT}.`,
  right: "That’s the one. Press to go again.",
};

export default function CodeFieldPreview() {
  return <CodeField label="Six-digit code" check={code => code === RIGHT} messages={MESSAGES} demo={["590173", RIGHT]} />;
}
