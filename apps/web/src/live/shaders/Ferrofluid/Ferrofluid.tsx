import { MeasuredBox } from "@/live/kit/MeasuredBox/MeasuredBox";
import { ferrofluid } from "./scene";
import styles from "./Ferrofluid.module.css";

export function Ferrofluid() {
  return (
    <MeasuredBox
      scene={ferrofluid}
      side="5 cm"
      label="A dish of magnetic liquid in a measured box, 5 centimetres on each side. Drag or use the arrow keys to turn it. Tap, or press Space, to bring up a magnet, and again to drop it away."
      hint="Tap to raise or drop the magnet"
      className={styles.studio!}
      still={<span className={styles.dish} />}
    />
  );
}
