import { useState } from "react";
import { SegmentedControl } from "@/live/controls/SegmentedControl/SegmentedControl";
import { FlipBook } from "./FlipBook";
import styles from "./FlipBookPreview.module.css";
import type { CardMeta } from "@/lib/types";

const VIEWS = ["Drawing", "Pages"] as const;

export const meta: CardMeta = {
  title: "Flip Book",
  description: "A hand-drawn flip book of a great worm breaching the dunes. Drag sideways to thumb the pages, or switch to Pages to watch them turn.",
  size: "wide",
  surface: {
    light: { swatch: "orange", ground: "#d97400", content: ["#1c1208"] },
    dark: { swatch: "orange", ground: "#d97400", content: ["#1c1208"] },
  },
};

export default function FlipBookPreview() {
  const [view, setView] = useState<string>(VIEWS[0]);

  return (
    <div className={styles.stage}>
      <div className={styles.toggle}>
        <SegmentedControl label="Flip book view" options={VIEWS} defaultValue={VIEWS[0]} onChange={setView} />
      </div>
      <div className={styles.book}>
        <FlipBook pages={view === "Pages"} />
      </div>
    </div>
  );
}
