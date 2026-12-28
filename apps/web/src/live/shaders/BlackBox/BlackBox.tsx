import { MeasuredBox } from "@/live/kit/MeasuredBox/MeasuredBox";
import { blackHole } from "./scene";
import styles from "./BlackBox.module.css";

export function BlackBox() {
  return (
    <MeasuredBox
      scene={blackHole}
      side="60 AU"
      label="A black hole in a measured box, 60 astronomical units on each side. Drag or use the arrow keys to turn it. Tap, or press Space, to drop in a star."
      hint="Tap to drop in a star"
      className={styles.space!}
      still={<span className={styles.hole} />}
    />
  );
}
