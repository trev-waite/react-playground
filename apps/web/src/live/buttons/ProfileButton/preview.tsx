import { ProfileButton } from "./ProfileButton";
import type { CardMeta } from "@/lib/types";

export const meta: CardMeta = {
  title: "Profile Button",
  description: "A soft silhouette that opens into a dark room with the profile and its settings. Press it to step in; the arrow takes you back.",
  surface: {
    light: { swatch: "paper", content: ["#000000"] },
    dark: { swatch: "paper", content: ["#000000"] },
  },
};

const PROFILE = { name: "Bruce Wayne", handle: "@blurryface" };

export default function ProfileButtonPreview() {
  return <ProfileButton profile={PROFILE} size={112} />;
}
