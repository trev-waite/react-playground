import { useLayoutEffect, useRef } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { startDriving } from "./scene";
import styles from "./NightDrive.module.css";

export function NightDrive() {
  const ref = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const scene = useRef<ReturnType<typeof startDriving>>(undefined);

  useLayoutEffect(() => {
    const stage = ref.current;
    const canvas = stage?.querySelector("canvas");
    const surface = stage?.querySelector("button");
    if (!stage || !canvas || !surface) return;
    const running = startDriving({ stage, canvas, surface });
    scene.current = running;
    if (opened.current) running?.open();
    return () => {
      running?.stop();
      scene.current = undefined;
    };
  }, []);

  return (
    <Stage
      className={styles.stage}
      onOpen={() => {
        opened.current = true;
        scene.current?.open();
      }}
    >
      <div ref={ref} className={styles.frame}>
        <canvas className={styles.canvas} aria-hidden="true" />
        <button
          className={styles.surface}
          type="button"
          aria-label="A night road with “Not all those who wander are lost” painted along it."
        />
      </div>
    </Stage>
  );
}
