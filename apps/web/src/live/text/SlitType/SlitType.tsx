import { useLayoutEffect, useRef } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { startTitles } from "./scene";
import styles from "./SlitType.module.css";

export function SlitType() {
  const ref = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const scene = useRef<ReturnType<typeof startTitles>>(undefined);

  useLayoutEffect(() => {
    const stage = ref.current;
    const canvas = stage?.querySelector("canvas");
    const surface = stage?.querySelector("button");
    const caption = stage?.querySelector<HTMLElement>(`.${styles.caption}`);
    if (!stage || !canvas || !surface || !caption) return;
    const running = startTitles({ stage, canvas, surface, caption });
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
        <span className={styles.caption} aria-live="off" />
        <button className={styles.surface} type="button" aria-label="Changing words cut into slits. Press to show the next words; press and hold to pause." />
      </div>
    </Stage>
  );
}
