import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type RefObject } from "react";
import { controls, isDial, type ControlId, type DialId, type RaceCar } from "./raceCar";
import { pageName } from "./raceWheel";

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
  function pull(event: PointerEvent) {
    const held = drag.current;
    if (!held) return;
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
    <div ref={spots} className="spots" role="group" aria-label="Steering wheel controls" hidden={!active}>
      <style>{styles}</style>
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
            <span className="tip">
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

const styles = `
.spots{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1}
.spots[hidden]{display:none}
.spots button{all:unset;box-sizing:border-box;position:absolute;left:0;top:0;border-radius:50%;pointer-events:auto;cursor:pointer;touch-action:none;-webkit-tap-highlight-color:transparent;visibility:hidden}
.spots button[data-dial]{cursor:ns-resize}
.spots button[data-kind=screen]{border-radius:8px}
.spots button[data-kind=thumb],.spots button[data-kind=paddle]{border-radius:8px}
.spots button:hover{box-shadow:0 0 0 1.5px rgb(255 255 255 / .55)}
.spots button:focus-visible{box-shadow:0 0 0 2px #fff,0 0 0 4px #000}
.spots button:hover,.spots button:focus-visible{z-index:1}
.spots .tip{position:absolute;left:50%;bottom:calc(100% + 8px);transform:translateX(-50%);width:max-content;max-width:216px;padding:8px 16px;border-radius:12px;background:rgb(12 13 15 / .92);color:#c9ccd1;font:400 13px/16px system-ui,sans-serif;pointer-events:none;box-shadow:0 8px 24px rgb(0 0 0 / .32)}
.spots .tip b{display:flex;justify-content:space-between;gap:16px;color:#fff;font-weight:600;line-height:16px;margin-bottom:4px}
.spots .tip em{font-style:normal;font-variant-numeric:tabular-nums;color:#ff9a3d}
.spots [data-edge=left] .tip{left:0;transform:none}
.spots [data-edge=right] .tip{left:auto;right:0;transform:none}
`;
