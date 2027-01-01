import { useState } from "react";
import { RollingDigit } from "./RollingDigit";
import type { Motion } from "./rollingPlace";
import { useStagger } from "./useStagger";
import styles from "./RollingNumber.module.css";

type RollingNumberProps = {
  value: number;
  /** A loose drop, one digit after another, or a quick rigid flip, all together. */
  motion?: Motion;
};

/** A whole number whose changed digits roll over to the new ones, down as it grows and up as it shrinks. Sized and coloured by the text around it. */
export function RollingNumber({ value, motion = "drop" }: RollingNumberProps) {
  const [roll, setRoll] = useState({ value, falls: true, places: String(value).length });
  const text = String(value);
  const [opened] = useState(text.length);
  const delays = useStagger(text);
  if (roll.value !== value) setRoll({ value, falls: value > roll.value, places: Math.max(roll.places, text.length) });

  return (
    <>
      <span className={styles.number} data-motion={motion} style={{ width: `${text.length}ch` }} aria-hidden="true">
        {Array.from({ length: roll.places }, (_, place) => (
          <span key={place} className={styles.place} style={{ right: `${place}ch` }}>
            <RollingDigit
              digit={text.at(-1 - place) ?? ""}
              motion={motion}
              enters={place >= opened}
              falls={roll.falls}
              delay={motion === "flip" ? 0 : delays[place]}
            />
          </span>
        ))}
      </span>
      <span className={styles.spoken} aria-live="polite">
        {value}
      </span>
    </>
  );
}
