import { FRAME_MS, FRAMES, valueAt, type Blame, type Motion } from "./motion";
import type { View } from "./player";
import styles from "./Curve.module.css";

/** The values the plot has room for: a little below the start, and past the target. */
const [LOW, HIGH] = [-0.12, 1.24];

const height = (value: number) => ((HIGH - value) / (HIGH - LOW)) * 100;
const dot = (values: Motion, frame: number) => `M${frame} ${height(values[frame]!).toFixed(2)}`;

/** The motion as a graph, a dot for each frame, beside the block that moved. */
export function Graph() {
  return (
    <div className={styles.graph}>
      <div className={styles.plot} data-plot="">
        <svg viewBox={`0 0 ${FRAMES - 1} 100`} preserveAspectRatio="none" role="img" aria-label="The motion’s value at each frame, from its start to its target">
          <path className={styles.guides} d={[0, 1].map(value => `M0 ${height(value)}H${FRAMES - 1}`).join("")} />
          <path className={styles.ahead} data-dots="" />
          <g className={styles.recorded}>
            <path className={styles.dots} data-dots="" />
            <path className={styles.leaps} data-leaps="" />
            <path className={styles.blamed} data-blamed="" />
          </g>
        </svg>
      </div>
      <div className={styles.rail}>
        <div className={styles.block} data-block="" />
      </div>
    </div>
  );
}

export function graphView(root: HTMLElement): View {
  const all = <T extends Element>(name: string) => Array.from(root.querySelectorAll<T>(`[data-${name}]`));
  const [dots, [leaps], [marks]] = [all("dots"), all("leaps"), all("blamed")];
  const [plot, block] = [all<HTMLElement>("plot")[0]!, all<HTMLElement>("block")[0]!];
  let marked: Blame | undefined;

  function mark(values: Motion, blame: Blame | undefined) {
    marks!.setAttribute("d", [...(blame?.frames ?? [])].map(frame => `${dot(values, frame)}h0`).join(""));
    leaps!.setAttribute("d", [...(blame?.leaps ?? [])].map(frame => dot(values, frame - 1) + dot(values, frame).replace("M", "L")).join(""));
  }

  return {
    shape(values: Motion) {
      const every = values.map((_, frame) => `${dot(values, frame)}h0`).join("");
      for (const path of dots) path.setAttribute("d", every);
      mark(values, (marked = undefined));
    },
    playTo(values: Motion, frame: number, blame: Blame | undefined) {
      if (marked !== blame) mark(values, (marked = blame));
      block.style.setProperty("--at", `${height(valueAt(values, frame * FRAME_MS)).toFixed(3)}%`);
      // Up to half way past the last frame reached, so no dot is ever cut in two.
      root.style.setProperty("--recorded", `${(((Math.floor(frame) + 0.5) / (FRAMES - 1)) * 100).toFixed(2)}%`);
      return false;
    },
    place({ clientX, clientY }) {
      const box = plot.getBoundingClientRect();
      const [x, y] = [(clientX - box.left) / box.width, (clientY - box.top) / box.height];
      return {
        frame: Math.round(Math.min(1, Math.max(0, x)) * (FRAMES - 1)),
        value: HIGH - Math.min(1, Math.max(0, y)) * (HIGH - LOW),
      };
    },
  };
}
