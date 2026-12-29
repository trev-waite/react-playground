import { icon, Slider } from "./Controls";
import styles from "./F1Aero.module.css";
import { pi } from "./maths";
import type { RaceCar } from "./raceCar";
import { wheelLock } from "./raceCar";
import { useRaceCar } from "./RaceControls";
import { circuitPath, mapPosition } from "./silverstone";

export function DriverReadings({ car }: { car: RaceCar }) {
  const { speed, battery, distance } = useRaceCar(car);
  const { x, y, name } = mapPosition(distance);
  return (
    <>
      <div>
        <div className={styles.label}>Speed</div>
        <strong>
          {Math.round(speed * 3.6)} <small>km/h</small>
        </strong>
      </div>
      <div>
        <div className={styles.label}>Battery</div>
        <strong>
          {battery.toFixed(1)} <small>MJ</small>
        </strong>
      </div>
      <div className={styles.circuit}>
        <svg viewBox="260 200 405 625" aria-hidden="true">
          <path d={circuitPath} stroke="currentColor" opacity=".7" strokeWidth="14" />
          <circle cx={x} cy={y} r="32" fill="var(--accent)" stroke="var(--paper-bottom)" strokeWidth="10" />
        </svg>
        <div className={styles.label}>{name}</div>
      </div>
    </>
  );
}

/** The car laps by itself until the visitor moves a pedal or the wheel. This hands it back. */
export function AutoLap({ car }: { car: RaceCar }) {
  const { auto } = useRaceCar(car);
  return (
    <button
      type="button"
      className={`${styles.toggle} ${styles.words}`}
      aria-pressed={auto}
      title={auto ? "The car drives itself. Move a slider to take over" : "Let the car drive itself again"}
      onClick={() => car.set({ auto: !auto })}
    >
      {icon("M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M3.4 10.5h6.5M20.6 10.5h-6.5M12 14.5V21")}
      Auto lap
    </button>
  );
}

export function DriverInputs({ car }: { car: RaceCar }) {
  const { throttle, brake, steer, gap } = useRaceCar(car);
  return (
    <>
      <Slider label="Throttle" min={0} max={100} step={1} unit="%" value={Math.round(throttle * 100)} onChange={v => car.set({ throttle: v / 100 })} />
      <Slider label="Brake" min={0} max={100} step={1} unit="%" value={Math.round(brake * 100)} onChange={v => car.set({ brake: v / 100 })} />
      <Slider label="Steering" min={-100} max={100} step={1} unit="°" value={Math.round((steer * wheelLock * 180) / pi)} onChange={v => car.set({ steer: (v * pi) / 180 / wheelLock })} />
      <Slider label="Gap ahead" min={0.2} max={3} step={0.1} unit="s" value={Math.round(gap * 10) / 10} onChange={v => car.set({ gap: v })} />
    </>
  );
}
