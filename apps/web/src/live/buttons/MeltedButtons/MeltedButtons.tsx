import { useEffect, useRef } from "react";
import { MATERIALS } from "./materials";
import { startMeltedButtons } from "./scene";
import styles from "./MeltedButtons.module.css";

export function MeltedButtons() {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    return startMeltedButtons(root);
  }, []);

  return (
    <div ref={rootRef} className={styles.root}>
      <div className={styles.grid}>
        {MATERIALS.map(({ name }) => (
          <button key={name} type="button" className={styles.button} data-material={name}>
            <canvas className={styles.canvas} aria-hidden="true" />
            <span className={styles.label}>{name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
