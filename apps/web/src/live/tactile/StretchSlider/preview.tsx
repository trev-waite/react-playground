import { StretchSlider } from "./StretchSlider";
import styles from "./StretchSliderPreview.module.css";
import type { FamilyMemberMeta } from "@/lib/types";

export const meta: FamilyMemberMeta = {
  title: "Stretch Slider",
};

export default function StretchSliderPreview() {
  return (
    <div className={styles.stage}>
      <StretchSlider label="Progress" defaultValue={40} />
    </div>
  );
}
