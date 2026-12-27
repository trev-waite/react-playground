import { useEffect, useRef, useState } from "react";
import { icon } from "./Controls";
import styles from "./AirLab.module.css";
import type { Case, published } from "./cases";
import { fmt, miss, range } from "./format";
import { gridNames } from "./grid";
import type { Estimate } from "./estimate";
import type { Figures } from "./loads";

/** An earlier, steadier run of the same model, to compare with. */
export type Before = { case: Case; figures: Figures };
type Known = (typeof published)[keyof typeof published];
type Metric = { name: string; unit: string; digits: number; most: number; of: (f: Figures) => Estimate | null; by?: number; known?: [number, number] };

const vehicle: Metric[] = [
  { name: "Downforce", unit: "kN", digits: 2, most: 16, by: 1e-3, of: f => f.down },
  { name: "Drag", unit: "kN", digits: 2, most: 6, by: 1e-3, of: f => f.drag },
  { name: "Downforce per drag", unit: "", digits: 2, most: 0, of: f => f.efficiency },
  { name: "On the front axle", unit: "%", digits: 0, most: 0, by: 100, of: f => f.balance },
];
const body = (known: Known): Metric[] => [
  { name: "Drag", unit: "Cd", digits: 3, most: 0.5, of: f => f.cd, known: known?.cd },
  { name: "Lift", unit: "Cl", digits: 3, most: 0.8, of: f => f.cl, known: known?.cl },
  { name: "Drag force", unit: "N", digits: 1, most: 0, of: f => f.drag },
  { name: "Lift force", unit: "N", digits: 1, most: 0, by: -1, of: f => f.down },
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

type Props = { figures: Figures | null; wheeled: boolean; known: Known; before: Before | null; now: Case; rough: boolean; ready: boolean; busy: boolean } & Omit<PartsProps, "figures">;

/** The model's loads and what makes them, and how they compare with the last run or with published ones. */
export function Metrics({ figures, wheeled, known, before, now, rough, ready, busy, ...parts }: Props) {
  const [expanded, expand] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!expanded) return;
    const outside = (e: Event) => {
      if (!toggle.current?.parentElement?.contains(e.target as Node)) expand(false);
    };
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      expand(false);
      toggle.current?.focus({ preventScroll: true });
    };
    const events = new AbortController();
    const { signal } = events;
    document.addEventListener("pointerdown", outside, { capture: true, signal });
    document.addEventListener("focusin", outside, { signal });
    document.addEventListener("keydown", close, { signal });
    return () => events.abort();
  }, [expanded]);
  const against = before && differs(before.case, now);
  const metrics = (wheeled ? vehicle : body(known?.body ? undefined : known)).map(m => {
    const by = m.by ?? 1;
    const read = figures && m.of(figures);
    const value = read && read.value * by,
      error = read ? read.error * Math.abs(by) : 0;
    const old = against ? m.of(before.figures) : null;
    const was = old ? old.value * by : null;
    const change = value !== null && was !== null ? value - was : 0;
    const overlap = read && old && Math.abs(read.value - old.value) <= read.error + old.error;
    const moved = was === null ? "" : !ready || !read ? `was ${fmt(was, m.digits)}` : overlap ? "Ranges overlap" : `${change > 0 ? "▲" : "▼"} ${fmt(Math.abs(change), m.digits)}`;
    return { ...m, value, error, was, moved, text: value === null ? "—" : fmt(value, m.digits) };
  });
  const pending = (value: number | null) => value === null || rough || undefined;
  return (
    <section className={styles.instruments} aria-label="Loads" aria-busy={busy || undefined}>
      <div className={styles.main}>
        {metrics.slice(0, 2).map(({ name, unit, digits, most, known: band, value, error, was, moved, text }, index) => {
          const share = (v: number) => 100 * Math.min(1, Math.max(0, v / most)) + "%";
          const bare = figures?.body?.[index];
          return (
            <div key={name} role="group" aria-label={name}>
              <div className={styles.label}>
                {name}{now.model.startsWith("Ahmed") && " + stilts"}
                {value !== null && <span title="Estimated 90% error range">± {fmt(error, digits)}</span>}
              </div>
              <strong data-pending={pending(value)}>
                {text}
                <small>{unit}</small>
              </strong>
              <div className={styles.meter}>
                <span style={{ transform: `scaleX(${value === null ? 0 : Math.min(1, Math.max(0, value / most))})` }} />
                {value !== null && <u style={{ left: share(value - error), right: `calc(100% - ${share(value + error)})` }} />}
                {band && <i data-band style={{ left: share(band[0]), right: `calc(100% - ${share(band[1])})` }} />}
                {was !== null && <i style={{ left: share(was) }} />}
              </div>
              {moved ? (
                <p>{ready ? <b>{moved}</b> : moved}</p>
              ) : known?.body ? (
                <p>
                  Body <b>{bare && ready ? `${fmt(bare.value, 3)} ± ${fmt(bare.error, 3)}` : "—"}</b>
                  <br />Test {fmt(known.body[index]!, 3)}
                </p>
              ) : (
                band && (
                  <p>
                    {known!.theory ? "Theory" : "Tests"} {range(band, 3)}
                    {value !== null && !rough && <b> {miss(band, value, known!.absoluteLift && unit === "Cl")}</b>}
                  </p>
                )
              )}
            </div>
          );
        })}
      </div>
      <div className={styles.breakdown}>
        <button type="button" ref={toggle} aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {figures?.parts.find(p => p.id === parts.chosen)?.name ?? (figures && figures.parts.length > 1 ? "Loads by part" : "More loads")} {icon("M7 10l5 5 5-5")}
        </button>
        {expanded && <div className={styles.sheet}>
          {against && <div className={styles.against}>Compared with {against}</div>}
          <div className={styles.rest}>
            {metrics.slice(2).map(({ name, unit, digits, value, error, moved, text }) => (
              <div key={name} role="group" aria-label={name}>
                <span>{name}</span>
                {moved && <span>{moved}</span>}
                <strong data-pending={pending(value)}>
                  {text}
                  <small>
                    {value !== null && `± ${fmt(error, digits)}`} {unit}
                  </small>
                </strong>
              </div>
            ))}
          </div>
          {figures && figures.parts.length > 1 && <Parts figures={figures} wheeled={wheeled} {...parts} />}
        </div>}
      </div>
    </section>
  );
}

type PartsProps = { figures: Figures; wheeled: boolean; thin: number[]; note: string; chosen: number; onPoint: (id: number) => void; onChoose: (id: number) => void };

/** Which parts make the load. Pointing at one, or choosing it, picks it out on the model. */
function Parts({ figures, wheeled, thin, note, chosen, onPoint, onChoose }: PartsProps) {
  // Rows that go from under the pointer never hear it leave.
  useEffect(() => () => onPoint(-1), [onPoint]);
  // The biggest few, kept in the model's own order so rows don't swap as the loads move.
  const sizes = figures.parts.map(p => Math.abs(p.share)).sort((a, b) => b - a);
  const least = sizes[7] ?? 0;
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
