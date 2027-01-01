import { useState } from "react";
import { SegmentedControl } from "@/live/controls/SegmentedControl/SegmentedControl";
import { SeamlessButton } from "./SeamlessButton";
import styles from "./SeamlessButtonPreview.module.css";
import type { FamilyMemberMeta } from "@/lib/types";

export const meta: FamilyMemberMeta = {
  title: "Seamless Button",
};

const TWISTS = { Plain: undefined, Lean: "lean", Ember: "ember", Grain: "grain", Drip: "drip" } as const;
const NAMES = Object.keys(TWISTS) as (keyof typeof TWISTS)[];

export default function SeamlessButtonPreview() {
  const [name, setName] = useState(NAMES[0]!);

  return (
    <div className={styles.stage}>
      <SeamlessButton twist={TWISTS[name]}>Continue</SeamlessButton>
      <div className={styles.picker}>
        <SegmentedControl
          label="Twist"
          options={NAMES}
          value={name}
          onChange={picked => setName(picked as keyof typeof TWISTS)}
        />
      </div>
    </div>
  );
}
