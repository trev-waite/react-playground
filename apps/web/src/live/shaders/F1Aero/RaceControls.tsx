import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { controls, isDial, pageName, type ControlId, type DialId, type RaceCar } from "./raceCar";
import styles from "./RaceControls.module.css";

export function useRaceCar(car: RaceCar) {
  useSyncExternalStore(car.subscribe, car.version, car.version);
  return car.state;
}
const latches = ["boost", "anti", "limiter", "recharge", "radio", "launch"] as const;
const isLatch = (id: ControlId): id is (typeof latches)[number] => (latches as readonly string[]).includes(id);

// Real buttons laid over the drawn wheel. The renderer moves each one with
// the control it stands for.
export function RaceControls({
  car,
  spots,
  active,
}: {
  car: RaceCar;
  spots: RefObject<HTMLDivElement | null>;
  active: boolean;
}) {
  const state = useRaceCar(car);
  const [shown, show] = useState<ControlId | null>(null);
  const leave = (id: ControlId) => show(now => (now === id ? null : now));
  const drag = useRef<{ id: DialId; y: number; from: number; moved: boolean } | null>(null);
  const travel = useRef(0);
  useEffect(() => {
    const layer = spots.current!;
    function scroll(event: WheelEvent) {
      const id = (event.target as Element).closest<HTMLElement>("[data-dial]")?.dataset.dial as DialId | undefined;
      if (!id || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      travel.current += event.deltaY;
      if (Math.abs(travel.current) < 24) return;
      car.turn(id, car.state.dials[id] - Math.sign(travel.current));
      travel.current = 0;
    }
    layer.addEventListener("wheel", scroll, { passive: false });
    return () => layer.removeEventListener("wheel", scroll);
  }, [car, spots]);
  // Hold the wheel still under the pointer, and under the focus ring.
  useEffect(() => car.grip(shown !== null), [car, shown]);
  function pull(event: ReactPointerEvent) {
    const held = drag.current;
    if (!held || !event.buttons) return;
    const steps = Math.round((held.y - event.clientY) / 14);
    if (steps) held.moved = true;
    if (held.moved && car.state.dials[held.id] !== held.from + steps) car.turn(held.id, held.from + steps);
  }
  const reading = (id: ControlId) =>
    id === "balance"
      ? car.frontShare().toFixed(1) + "% front"
      : isDial(id)
        ? String(state.dials[id])
        : isLatch(id)
          ? state[id] ? "On" : "Off"
          : id === "page"
            ? pageName(car)
            : "";
  return (
    <div ref={spots} className={styles.spots} role="group" aria-label="Steering wheel controls" hidden={!active}>
      {controls.map(({ id, name, kind, about, ...control }) => (
        <button
          key={id}
          type="button"
          data-kind={kind}
          data-dial={isDial(id) ? id : undefined}
          aria-label={name}
          aria-pressed={isLatch(id) ? state[id] : undefined}
          {...("max" in control && {
            role: "spinbutton",
            "aria-valuemin": control.min,
            "aria-valuemax": control.max,
            "aria-valuenow": state.dials[id as DialId],
          })}
          onPointerEnter={event => event.pointerType === "mouse" && show(id)}
          onPointerLeave={() => leave(id)}
          onFocus={event => event.currentTarget.matches(":focus-visible") && show(id)}
          onBlur={() => leave(id)}
          onPointerDown={event => {
            if (!isDial(id) || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id, y: event.clientY, from: state.dials[id], moved: false };
          }}
          onPointerMove={pull}
          onLostPointerCapture={() => setTimeout(() => (drag.current = null))}
          onClick={event => {
            if (drag.current?.moved) return;
            if (isDial(id) && event.shiftKey) car.turn(id, state.dials[id] - 1);
            else car.press(id);
          }}
          onKeyDown={event => {
            const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
            if (!step || !isDial(id)) return;
            event.preventDefault();
            car.turn(id, state.dials[id] + step);
          }}
        >
          {shown === id && (
            <span className={styles.tip}>
              <b>
                {name}
                {reading(id) && <em>{reading(id)}</em>}
              </b>
              {about}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
