import { WireSphere } from "./WireSphere";
import type { FamilyMemberMeta } from "@/lib/types";

export const meta: FamilyMemberMeta = {
  title: "Wire Sphere",
};

export default function WireSpherePreview() {
  return <WireSphere size={80} />;
}
