import { MeasuredBox } from "@/live/kit/MeasuredBox/MeasuredBox";
import { iceberg } from "./scene";
import styles from "./Iceberg.module.css";

export function Iceberg() {
  return (
    <MeasuredBox
      scene={iceberg}
      side="1 km"
      label="An iceberg afloat in a measured box of sea, 1 kilometre on each side. Drag or use the arrow keys to turn it. Tap, or press Space, to break off a piece."
      hint="Tap to break off a piece"
      className={styles.sea!}
      still={<span className={styles.berg} />}
    />
  );
}
