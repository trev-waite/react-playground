import { useLayoutEffect, useRef } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { startSpeedType } from "./scene";
import styles from "./SpeedType.module.css";

export function SpeedType() {
  const ref = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const scene = useRef<ReturnType<typeof startSpeedType>>(undefined);

  useLayoutEffect(() => {
    const stage = ref.current;
    const canvas = stage?.querySelector("canvas");
    const surface = stage?.querySelector("button");
    if (!stage || !canvas || !surface) return;
    const running = startSpeedType({ stage, canvas, surface });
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
        <span className={styles.caption}>Slow is smooth. Smooth is fast.</span>
        <button className={styles.surface} type="button" aria-label="Send the letters round a lap. Sweep across them to push them along." />
      </div>
    </Stage>
  );
}
