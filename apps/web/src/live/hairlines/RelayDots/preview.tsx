import { RelayDots } from "./RelayDots";
import type { FamilyMemberMeta } from "@/lib/types";

export const meta: FamilyMemberMeta = {
  title: "Relay Dots",
};

export default function RelayDotsPreview() {
  return <RelayDots size={80} />;
}
