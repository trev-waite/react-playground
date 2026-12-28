import styles from "./AirLab.module.css";

type Stage = "building" | "settling" | "still" | "steady";

const wait = (seconds: number) =>
  seconds > 90 ? `~${Math.round(seconds / 60)} min left` : seconds > 15 ? `~${10 * Math.ceil(seconds / 10)} s left` : "Almost done";

/** The time and fraction both refer to the entire solve, including the grids yet to come. */
export function Progress({ stage, words, share, left }: { stage: Stage; share: number; words: string; left: number | null }) {
  return (
    <div className={styles.progress}>
      <span role="status">{words}</span>
      {stage === "settling" && share < 1 && left !== null && <span>{wait(left)}</span>}
      {stage !== "steady" && (
        <div role="progressbar" aria-label="Solving" aria-valuenow={stage === "building" ? undefined : Math.round(100 * share)}>
          <span style={{ transform: `scaleX(${stage === "building" ? 0 : share})` }} />
        </div>
      )}
    </div>
  );
}
