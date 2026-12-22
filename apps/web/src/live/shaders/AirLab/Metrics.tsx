import styles from "./AirLab.module.css";
import type { Case, published } from "./cases";
import { fmt, miss, range } from "./format";
import { gridNames } from "./grid";
import type { Figures } from "./loads";

/** An earlier, steadier run of the same model, to compare with. */
export type Before = { case: Case; figures: Figures };
type Known = (typeof published)[keyof typeof published];
type Metric = { name: string; unit: string; digits: number; most: number; of: (f: Figures) => number | null; known?: [number, number] };

const vehicle: Metric[] = [
  { name: "Downforce", unit: "kN", digits: 2, most: 16, of: f => f.down / 1000 },
  { name: "Drag", unit: "kN", digits: 2, most: 6, of: f => f.drag / 1000 },
  { name: "Downforce per drag", unit: "", digits: 2, most: 6, of: f => f.down / f.drag },
  { name: "On the front axle", unit: "%", digits: 0, most: 100, of: f => f.balance && 100 * f.balance },
];
const body = (known: Known): Metric[] => [
  { name: "Drag", unit: "Cd", digits: 3, most: 0.5, of: f => f.cd, known: known?.cd },
  { name: "Lift", unit: "Cl", digits: 3, most: 0.8, of: f => f.cl, known: known?.cl },
  { name: "Drag force", unit: "N", digits: 1, most: 0, of: f => f.drag },
  { name: "Lift force", unit: "N", digits: 1, most: 0, of: f => -f.down },
];

/** What the earlier run had set differently, or nothing if it was the same. */
function differs(was: Case, now: Case) {
  return [
    was.speed !== now.speed && `${was.speed} km/h`,
    was.ride !== now.ride && `${was.ride} mm ride`,
    was.length !== now.length && `${fmt(was.length, 2)} m long`,
    was.grid !== now.grid && gridNames[was.grid],
  ]
    .filter(Boolean)
    .join(", ");
}

/** The whole model's loads, how they compare with the last run or with published ones, and whether they have settled. */
export function Metrics({ figures, wheeled, known, before, now, rough, ready, busy, progress, status }: { figures: Figures | null; wheeled: boolean; known: Known; before: Before | null; now: Case; rough: boolean; ready: boolean; busy: boolean; progress: number; status: string | undefined }) {
  const against = before && differs(before.case, now);
  return (
    <div>
      <div className={styles.instruments} aria-busy={busy || undefined}>
        {(wheeled ? vehicle : body(known)).map(({ name, unit, digits, most, of, known: band }) => {
          const value = figures && of(figures);
          const was = against ? of(before.figures) : null;
          const change = value !== null && was !== null ? value - was : 0;
          const share = (v: number) => 100 * Math.min(1, Math.max(0, v / most)) + "%";
          return (
            <div key={name} role="group" aria-label={name}>
              <div className={styles.label}>{name}</div>
              <strong data-pending={value === null || rough || undefined}>
                {value === null ? "—" : fmt(value, digits)}
                {unit && <small>{unit}</small>}
              </strong>
              {most > 0 && (
                <div className={styles.meter}>
                  <span style={{ transform: `scaleX(${value === null ? 0 : Math.min(1, Math.max(0, value / most))})` }} />
                  {band && <i data-band style={{ left: share(band[0]), right: `calc(100% - ${share(band[1])})` }} />}
                  {was !== null && <i style={{ left: share(was) }} />}
                </div>
              )}
              {was !== null ? (
                <p>
                  {ready ? (
                    <b>
                      {Math.abs(change) < 0.5 * 10 ** -digits ? "No change" : `${change > 0 ? "▲" : "▼"} ${fmt(Math.abs(change), digits)}`}
                    </b>
                  ) : (
                    `was ${fmt(was, digits)}`
                  )}
                </p>
              ) : (
                band && (
                  <p>
                    {known!.theory ? "Theory" : "Tests"} {range(band, 3)}
                    {value !== null && !rough && <b> {miss(band, value)}</b>}
                  </p>
                )
              )}
            </div>
          );
        })}
      </div>
      <div className={styles.status} role="status">
        <span className={styles.run}>
          <span style={{ transform: `scaleX(${progress})` }} />
        </span>
        {status}
        {against && <span>· compared with {against}</span>}
      </div>
    </div>
  );
}

/** Which parts make the load. Pointing at one, or choosing it, picks it out on the model. */
export function Parts({ figures, wheeled, thin, note, chosen, onPoint, onChoose }: { figures: Figures; wheeled: boolean; thin: number[]; note: string; chosen: number; onPoint: (id: number) => void; onChoose: (id: number) => void }) {
  // The biggest few, kept in the model's own order so rows don't swap as the loads move.
  const least = figures.parts.map(p => Math.abs(p.share)).sort((a, b) => b - a)[7] ?? 0;
  const shown = figures.parts.filter(p => Math.abs(p.share) >= least).slice(0, 8);
  const most = Math.max(...shown.map(p => Math.abs(p.share)), 1e-9);
  return (
    <section className={styles.parts} aria-label={wheeled ? "Downforce by part" : "Drag by part"}>
      <div className={styles.label}>
        {wheeled ? "Downforce by part" : "Drag by part"}
        <span>{wheeled ? "kN" : "Cd"}</span>
      </div>
      <ul onPointerLeave={() => onPoint(-1)}>
        {shown.map(({ id, name, share }) => (
          <li key={id}>
            <button type="button" aria-pressed={chosen === id} title={thin.includes(id) ? note : undefined} onPointerEnter={e => e.pointerType === "mouse" && onPoint(id)} onClick={() => onChoose(id)}>
              <span data-thin={thin.includes(id) || undefined}>{name}</span>
              <span className={styles.bar}>
                <span data-against={share < 0 || undefined} style={{ transform: `scaleX(${Math.abs(share) / most})` }} />
              </span>
              <span>{fmt(share, wheeled ? 2 : 3)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
