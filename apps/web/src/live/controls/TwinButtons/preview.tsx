import { TwinButtons } from "./TwinButtons";
import type { FamilyMemberMeta } from "@/lib/types";

export const meta: FamilyMemberMeta = {
  title: "Twin Buttons",
};

export default function TwinButtonsPreview() {
  return <TwinButtons label="View" />;
}
