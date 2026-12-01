import { useLayoutEffect, useRef } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { bindRule, type RuleParts } from "./bindRule";
import { formatReading, SLIDE_MAX, SLIDE_MIN } from "./reading";
import { piMark, scaleLabels, scaleTicks, tickPaths, VIEW_WIDTH } from "./scales";
import styles from "./SlideRule.module.css";

const BAND_HEIGHT = 24;
const TICK_LENGTHS = [11, 8, 5.5, 3.5] as const;
const START = { slide: Math.log10(2), cursor: Math.log10(7) };

type ScaleProps = {
  name: string;
  decades: 1 | 2;
  from: "top" | "bottom";
  inverted?: boolean;
};

function Scale({ name, decades, from, inverted = false }: ScaleProps) {
  const paths = tickPaths(scaleTicks(decades, inverted), TICK_LENGTHS, from, BAND_HEIGHT);
  const pi = decades === 1 ? piMark(inverted) : undefined;
  return (
    <div className={styles.scale} data-from={from} data-inverted={inverted || undefined} aria-hidden="true">
      <span className={styles.name}>{name}</span>
      <div className={styles.track}>
        <svg className={styles.ticks} viewBox={`0 0 ${VIEW_WIDTH} ${BAND_HEIGHT}`} preserveAspectRatio="none">
          {paths.map((d, level) => (
            <path key={level} d={d} data-level={level} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        {scaleLabels(decades, inverted).map(({ x, text, minor, crowded }) => (
          <span key={text} className={styles.label} data-minor={minor || undefined} data-crowded={crowded || undefined} style={{ left: `${x * 100}%` }}>
            {text}
          </span>
        ))}
        {pi !== undefined && <span className={`${styles.label} ${styles.pi}`} style={{ left: `${pi * 100}%` }}>π</span>}
      </div>
    </div>
  );
}

function Figure({ part, caption, value }: { part: string; caption: string; value: string }) {
  return (
    <span className={styles.figure}>
      <span className={styles.value} data-reading={part}>{value}</span>
      <span className={styles.caption}>{caption}</span>
    </span>
  );
}

export function SlideRule() {
  const ref = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const binding = useRef<ReturnType<typeof bindRule>>(undefined);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const find = <T extends Element>(selector: string) => root.querySelector<T>(selector);
    const parts: Partial<RuleParts> = {
      rule: find<HTMLElement>(`.${styles.rule}`) ?? undefined,
      track: find<HTMLElement>(`.${styles.track}`) ?? undefined,
      slide: find<HTMLElement>(`.${styles.slide}`) ?? undefined,
      cursor: find<HTMLElement>(`.${styles.cursor}`) ?? undefined,
      factor: find<HTMLElement>("[data-reading=factor]") ?? undefined,
      multiplier: find<HTMLElement>("[data-reading=multiplier]") ?? undefined,
      product: find<HTMLElement>("[data-reading=product]") ?? undefined,
      equals: find<HTMLElement>("[data-equals]") ?? undefined,
    };
    if (Object.values(parts).some(part => !part)) return;
    const bound = bindRule(parts as RuleParts, START);
    binding.current = bound;
    if (opened.current) bound.open();
    return () => {
      bound.stop();
      binding.current = undefined;
    };
  }, []);

  return (
    <Stage
      className={styles.stage}
      onOpen={() => {
        opened.current = true;
        binding.current?.open();
      }}
    >
      <div ref={ref} className={styles.layout}>
        <div className={styles.rule}>
          <div className={styles.stator} data-edge="top">
            <Scale name="A" decades={2} from="bottom" />
          </div>
          <div className={styles.slot}>
            <div
              className={styles.slide}
              role="slider"
              tabIndex={0}
              aria-label="Slide"
              aria-valuemin={SLIDE_MIN}
              aria-valuemax={SLIDE_MAX}
              aria-valuenow={0}
              aria-valuetext={"Left index at 1.00"}
            >
              <Scale name="B" decades={2} from="top" />
              <Scale name="CI" decades={1} from="top" inverted />
              <Scale name="C" decades={1} from="bottom" />
            </div>
          </div>
          <div className={styles.stator} data-edge="bottom">
            <Scale name="D" decades={1} from="top" />
          </div>
          <div
            className={styles.cursor}
            role="slider"
            tabIndex={0}
            aria-label="Cursor"
            aria-valuemin={0}
            aria-valuemax={1}
            aria-valuenow={0}
            aria-valuetext={"Reads 1.00 on D, 1.00 on C"}
          >
            <span className={styles.glass} />
          </div>
        </div>
        <p className={styles.readout}>
          <Figure part="factor" caption="Slide" value={formatReading(1)} />
          <span className={styles.operator} aria-label="times">×</span>
          <Figure part="multiplier" caption="Cursor" value={formatReading(1)} />
          <span className={styles.operator} data-equals="" aria-label="equals">=</span>
          <Figure part="product" caption="Product" value={formatReading(1)} />
        </p>
      </div>
    </Stage>
  );
}
