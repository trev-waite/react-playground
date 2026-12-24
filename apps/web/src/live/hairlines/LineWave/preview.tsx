import { LineWave } from "./LineWave";
import type { FamilyMemberMeta } from "@/lib/types";

export const meta: FamilyMemberMeta = {
  title: "Line Wave",
};

export default function LineWavePreview() {
  return <LineWave size={80} />;
}
