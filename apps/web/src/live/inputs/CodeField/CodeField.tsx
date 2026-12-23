import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { useShowcaseSteps } from "@/live/kit/useShowcaseSteps";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { BOX, DIGITS, FALL_MS, floors, lineStart, tick } from "./strokes";
import styles from "./CodeField.module.css";

/** A whole code is left standing this long before it is judged, so its last digit is seen to land. */
const JUDGE_MS = 340;
const TICK_MS = 760;
const SHOW_DIGIT_MS = 170;
const SHOW_REST_MS = 2100;

const SLOTS = Array.from({ length: DIGITS }, (_, index) => index);

type State = "asking" | "checking" | "wrong" | "right";

type CodeFieldProps = {
  label: string;
  /** Whether a whole code is the right one. A promise should settle on an answer; the lines breathe until it does. */
  check: (code: string) => boolean | Promise<boolean>;
  messages: Record<Exclude<State, "checking">, string>;
  /** Codes the field types for itself in a grid, one after another. */
  demo?: readonly string[];
};

type Judged = { code: string; count: number };

/** One place in the code. The digit that was there rolls out as the new one rolls in. */
function Slot({ index, digit }: { index: number; digit: string }) {
  const [roll, setRoll] = useState({ from: "", to: digit });
  if (roll.to !== digit) setRoll({ from: roll.to, to: digit });
  return (
    <span className={styles.slot} style={placeOf(index)}>
      {roll.from && <span key={`out-${roll.from}-${digit}`} className={styles.out}>{roll.from}</span>}
      {digit && <span key={`in-${digit}`} className={styles.in}>{digit}</span>}
    </span>
  );
}

function placeOf(index: number): CSSProperties {
  return { "--place": index, left: `${(lineStart(index) / BOX.width) * 100}%` } as CSSProperties;
}

export function CodeField({ label, check, messages, demo = [] }: CodeFieldProps) {
  const [code, setCode] = useState("");
  const [state, setState] = useState<State>("asking");
  const [fallen, setFallen] = useState<Judged>({ code: "", count: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const judging = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The latest code to be typed, so an answer about an earlier one is ignored. */
  const attempt = useRef(0);
  const hintId = useId();

  const right = state === "right";
  const hint = messages[state === "checking" ? "asking" : state];

  useEffect(() => () => {
    attempt.current++;
    clearTimeout(judging.current);
  }, []);

  useLines(rootRef, pathRef, right, fallen.count);

  async function judge(typed: string, own: number) {
    const answer = check(typed);
    if (answer instanceof Promise) setState("checking");
    const passed = await answer;
    if (own !== attempt.current) return;
    setState(passed ? "right" : "wrong");
    if (passed) return;
    setFallen(({ count }) => ({ code: typed, count: count + 1 }));
    setCode("");
  }

  function type(next: string) {
    const own = ++attempt.current;
    clearTimeout(judging.current);
    if (state !== "wrong") setState("asking");
    setCode(next);
    if (next.length === DIGITS) judging.current = setTimeout(() => void judge(next, own), JUDGE_MS);
  }

  useShowcaseSteps(rootRef, {
    take(step) {
      const place = step % ((demo.length + 1) * DIGITS);
      const showing = demo[Math.floor(place / DIGITS)] ?? "";
      const digits = (place % DIGITS) + 1;
      type(showing.slice(0, digits));
      return showing && digits === DIGITS ? SHOW_REST_MS : SHOW_DIGIT_MS;
    },
    end() {
      type("");
      setState("asking");
    },
  });

  function onType(text: string) {
    const digits = text.replace(/\D/g, "");
    type(right ? digits.slice(DIGITS, DIGITS * 2) : digits.slice(0, DIGITS));
  }

  return (
    <Stage className={styles.stage}>
      <div className={styles.layout}>
        <div ref={rootRef} className={styles.field} data-state={state}>
          <svg className={styles.lines} viewBox={`0 0 ${BOX.width} ${BOX.height}`} aria-hidden="true">
            <path ref={pathRef} />
          </svg>
          <div key={`standing-${fallen.count}`} className={styles.digits} aria-hidden="true">
            {SLOTS.map(index => <Slot key={index} index={index} digit={code[index] ?? ""} />)}
          </div>
          {fallen.code && (
            <div key={`fallen-${fallen.count}`} className={styles.fallen} aria-hidden="true">
              {SLOTS.map(index => <span key={index} className={styles.slot} style={placeOf(index)}>{fallen.code[index]}</span>)}
            </div>
          )}
          {code.length < DIGITS && <span className={styles.caret} style={placeOf(code.length)} />}
          <input
            className={styles.input}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label={label}
            aria-busy={state === "checking"}
            aria-describedby={hintId}
            value={code}
            onChange={event => onType(event.target.value)}
            onSelect={event => {
              const { value, selectionStart } = event.currentTarget;
              if (selectionStart !== value.length) event.currentTarget.setSelectionRange(value.length, value.length);
            }}
            onClick={() => {
              if (right) type("");
            }}
          />
        </div>
        <p key={hint} id={hintId} className={styles.hint} role="status">{hint}</p>
      </div>
    </Stage>
  );
}

/** Draws the lines under the digits: they fold into a tick when the code is `right`, and drop open for each wrong one. */
function useLines(
  rootRef: RefObject<HTMLElement | null>,
  pathRef: RefObject<SVGPathElement | null>,
  right: boolean,
  wrongs: number,
) {
  const lines = useRef<ReturnType<typeof startLines>>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const path = pathRef.current;
    if (!root || !path) return;
    const started = startLines(root, path);
    lines.current = started;
    return () => {
      started.stop();
      lines.current = null;
    };
  }, [rootRef, pathRef]);
  useLayoutEffect(() => lines.current?.fold(right), [right]);
  useLayoutEffect(() => {
    if (wrongs) lines.current?.drop();
  }, [wrongs]);
}

function startLines(root: HTMLElement, path: SVGPathElement) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let folding = false;
  let folded = 0;
  let dropped = FALL_MS;

  function paint() {
    const { path: d, weight } = folded > 0 ? tick(folded) : { path: floors(dropped), weight: tick(0).weight };
    path.setAttribute("d", d);
    path.style.strokeWidth = String(weight);
  }

  const loop = visibleLoop(root, (_, delta) => {
    const ms = reduced.matches ? TICK_MS + FALL_MS : Math.min(delta, 50);
    folded = Math.max(0, Math.min(1, folded + (folding ? ms : -ms * 1.6) / TICK_MS));
    dropped = Math.min(FALL_MS, dropped + ms);
    paint();
    return dropped < FALL_MS || folded !== (folding ? 1 : 0);
  });
  paint();

  return {
    fold(next: boolean) {
      folding = next;
      loop.wake();
    },
    drop() {
      dropped = 0;
      loop.wake();
    },
    stop: loop.stop,
  };
}
