import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { createFlick } from "@/live/kit/flick";
import { watchShowcase } from "@/live/kit/showcase";
import { Stage } from "@/live/kit/Stage/Stage";
import { startCarry } from "./carry";
import styles from "./ReorderList.module.css";

/** How long a finger rests on a row to pick it up, and how far it may stray before then, in pixels. */
const HOLD_MS = 220;
const SLOP = 8;

type ReorderListProps = {
  label: string;
  /** What the rows say, each one different, in the order they start in. */
  defaultItems: readonly string[];
  onReorder?: (items: readonly string[]) => void;
};

type Gesture = { id: number; row: string; x: number; y: number; from: number; carrying: boolean };

export function ReorderList({ label, defaultItems, onReorder }: ReorderListProps) {
  const [order, setOrder] = useState(defaultItems);
  const [lifted, setLifted] = useState<{ row: string; place: number }>();
  const [spoken, setSpoken] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  const carry = useRef<ReturnType<typeof startCarry>>(null);
  const gesture = useRef<Gesture>(null);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [flick] = useState(createFlick);
  const refocus = useRef<string>(null);

  const started = useEffectEvent(() => order);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const elements = new Map(Array.from(list.children, child => [(child as HTMLElement).dataset.row!, child as HTMLElement]));
    const running = startCarry(list, elements, started());
    carry.current = running;
    const unwatch = watchShowcase(list, showing => setOrder(running.show(showing)));
    return () => {
      unwatch();
      running.stop();
      carry.current = null;
    };
  }, []);

  useEffect(() => {
    if (!refocus.current) return;
    const place = order.indexOf(refocus.current);
    listRef.current?.children[place]?.querySelector("button")?.focus({ preventScroll: true });
    refocus.current = null;
  }, [order]);

  function rowHeight() {
    return listRef.current!.getBoundingClientRect().height / order.length;
  }

  function settle(next: readonly string[], row: string) {
    if (next.indexOf(row) !== order.indexOf(row)) onReorder?.(next);
    setOrder(next);
    setSpoken(`${row}, now ${next.indexOf(row) + 1} of ${next.length}.`);
  }

  function pickUp(current: Gesture) {
    clearTimeout(hold.current);
    current.carrying = true;
    current.from = carry.current!.placeOf(current.row);
    setLifted(undefined);
    carry.current!.lift(current.row);
    listRef.current!.dataset.carrying = "";
    flick.reset({ x: 0, y: current.from, at: performance.now() });
  }

  function putBack(row: string) {
    const place = order.indexOf(row);
    carry.current!.drop(0, place);
    setSpoken(`${row} back at ${place + 1}.`);
  }

  function onPointerDown(event: PointerEvent<HTMLUListElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    // A mouse and a finger are each primary; the first one down keeps the list.
    if (gesture.current && gesture.current.id !== event.pointerId) return;
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>("[data-row]")?.dataset.row;
    if (!row) return;
    const current: Gesture = { id: event.pointerId, row, x: event.clientX, y: event.clientY, from: 0, carrying: false };
    gesture.current = current;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.pointerType !== "touch" || target.closest("button")) pickUp(current);
    else hold.current = setTimeout(() => pickUp(current), HOLD_MS);
  }

  function onPointerMove(event: PointerEvent<HTMLUListElement>) {
    const current = gesture.current;
    if (current?.id !== event.pointerId) return;
    if (!current.carrying) {
      if (Math.hypot(event.clientX - current.x, event.clientY - current.y) > SLOP) {
        clearTimeout(hold.current);
        gesture.current = null;
      }
      return;
    }
    const at = current.from + (event.clientY - current.y) / rowHeight();
    flick.add({ x: 0, y: at, at: performance.now() });
    carry.current!.carry(at, event.clientX - current.x);
  }

  function onPointerEnd(event: PointerEvent<HTMLUListElement>) {
    const current = gesture.current;
    if (current?.id !== event.pointerId) return;
    clearTimeout(hold.current);
    gesture.current = null;
    if (!current.carrying) return;
    delete event.currentTarget.dataset.carrying;
    if (event.type === "pointerup") settle(carry.current!.drop(flick.velocity(performance.now()).y), current.row);
    else putBack(current.row);
  }

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const onTouchMove = (event: TouchEvent) => {
      if (gesture.current?.carrying) event.preventDefault();
    };
    list.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      list.removeEventListener("touchmove", onTouchMove);
      clearTimeout(hold.current);
    };
  }, []);

  function cancel() {
    if (!lifted) return;
    putBack(lifted.row);
    setLifted(undefined);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, row: string) {
    const place = order.indexOf(row);
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (event.repeat || gesture.current?.carrying) return;
      if (lifted) {
        refocus.current = row;
        setLifted(undefined);
        settle(carry.current!.drop(0, lifted.place), row);
      } else {
        carry.current!.lift(row);
        setLifted({ row, place });
        setSpoken(`${row} picked up, ${place + 1} of ${order.length}. Arrow keys move it, Space sets it down.`);
      }
      return;
    }
    if (!lifted) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    const to = event.key === "ArrowUp" ? lifted.place - 1 : event.key === "ArrowDown" ? lifted.place + 1 : undefined;
    if (to === undefined) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(order.length - 1, to));
    carry.current!.carry(next, 0);
    setLifted({ row, place: next });
    setSpoken(`${next + 1} of ${order.length}`);
  }

  return (
    <Stage className={styles.stage}>
      <div className={styles.layout}>
        <ul
          ref={listRef}
          className={styles.list}
          style={{ "--rows": order.length } as CSSProperties}
          aria-label={label}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
        >
          {order.map(row => (
            <li key={row} className={styles.row} data-row={row}>
              <span className={styles.slab} />
              <span className={styles.text}>{row}</span>
              <button
                type="button"
                className={styles.grip}
                aria-label={`Move “${row}”`}
                aria-pressed={lifted?.row === row}
                onKeyDown={event => onKeyDown(event, row)}
                onBlur={cancel}
              >
                <span className={styles.lines} />
              </button>
            </li>
          ))}
        </ul>
        <p className={styles.spoken} role="status">{spoken}</p>
      </div>
    </Stage>
  );
}
