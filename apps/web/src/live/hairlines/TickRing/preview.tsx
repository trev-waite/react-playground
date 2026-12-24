import { TickRing } from "./TickRing";
import type { FamilyMemberMeta } from "@/lib/types";

export const meta: FamilyMemberMeta = {
  title: "Tick Ring",
};

export default function TickRingPreview() {
  return <TickRing size={80} />;
}
