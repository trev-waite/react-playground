import { useState } from "react";
import { numberColumns } from "./numberColumns";
import styles from "./RollingNumber.module.css";

/** A whole number whose changed digits roll over to the new ones. Sized and coloured by the text around it. */
export function RollingNumber({ value }: { value: number }) {
  const [roll, setRoll] = useState({ from: value, to: value });
  if (roll.to !== value) setRoll({ from: roll.to, to: value });
  const previousValue = roll.from;
  const transitioning = previousValue !== value;
  const valueText = String(value);

  return (
    <>
      <span
        className={styles.numberViewport}
        style={{ width: `${Math.max(1, valueText.length)}ch` }}
        aria-hidden="true"
      >
        {transitioning ? (
          <span
            className={styles.numberTransition}
            key={`${previousValue}-${value}`}
          >
            {numberColumns(previousValue, value).map(
              (column, index) => (
                <span className={styles.digitColumn} key={index}>
                  {column.changed ? (
                    <>
                      {column.from == null ? null : (
                        <span className={styles.numberOutgoing}>
                          {column.from}
                        </span>
                      )}
                      {column.to == null ? null : (
                        <span className={styles.numberIncoming}>{column.to}</span>
                      )}
                    </>
                  ) : (
                    <span className={styles.numberUnchanged}>{column.to}</span>
                  )}
                </span>
              ),
            )}
          </span>
        ) : (
          <span className={styles.numberStatic}>{value}</span>
        )}
      </span>
      <span className={styles.srOnly} aria-live="polite">
        {value}
      </span>
    </>
  );
}
