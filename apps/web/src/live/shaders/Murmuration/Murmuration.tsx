import { MeasuredBox } from "@/live/kit/MeasuredBox/MeasuredBox";
import { murmuration } from "./scene";
import styles from "./Murmuration.module.css";

export function Murmuration() {
  return (
    <MeasuredBox
      scene={murmuration}
      side="200 m"
      label="A flock of starlings at dusk in a measured box, 200 metres on each side. Drag or use the arrow keys to turn it. Tap, or press Space, to send a falcon through."
      hint="Tap to send a falcon through"
      className={styles.dusk!}
      still={<span className={styles.flock} />}
    />
  );
}
