import { MeasuredBox } from "@/live/kit/MeasuredBox/MeasuredBox";
import { ferrofluid } from "./scene";
import styles from "./Ferrofluid.module.css";

export function Ferrofluid() {
  return (
    <MeasuredBox
      scene={ferrofluid}
      side="5 cm"
      label="A drop of magnetic liquid afloat with no weight in a measured box, 5 centimetres on each side. Drag or use the arrow keys to turn it. Tap, or press Space, to send in a magnet, and again to send it out."
      hint="Tap to send a magnet in or out"
      className={styles.studio!}
      still={<span className={styles.drop} />}
    />
  );
}
