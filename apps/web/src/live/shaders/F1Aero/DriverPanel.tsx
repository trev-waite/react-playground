import { icon, Slider } from "./Controls";
import styles from "./F1Aero.module.css";
import { pi } from "./maths";
import type { RaceCar } from "./raceCar";
import { wheelLock } from "./raceCar";
import { useRaceCar } from "./RaceControls";

export function DriverReadings({ car }: { car: RaceCar }) {
  const { speed, battery } = useRaceCar(car);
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
    </>
  );
}

export function DriverModes({ car }: { car: RaceCar }) {
  const { auto, straight } = useRaceCar(car);
  return (
    <>
      <button type="button" className={`${styles.toggle} ${styles.compact}`} aria-label="Drive a lap" aria-pressed={auto} onClick={() => car.set({ auto: !auto })}>
        {icon("M20 11a8 8 0 1 0-2 6M20 5v6h-6")}
        <span>Drive a lap</span>
      </button>
      <button type="button" className={`${styles.toggle} ${styles.compact}`} aria-label="Straight mode" aria-pressed={straight} onClick={() => car.set({ straight: !straight })}>
        {icon("M3 7h18M3 12h12M3 17h18")}
        <span>Straight mode</span>
      </button>
    </>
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
