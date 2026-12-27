import styles from "./AirLab.module.css";
import { ahmedAt40, type Model } from "./cases";
import { icon } from "./Controls";
import { fmt, mm } from "./format";
import { finest } from "./grid";
import { type Figures, withoutStilts } from "./loads";
import type { Taps } from "./renderer";
import type { Report } from "./session";

/** Load history, and the best estimate across it. */
function Spark({ samples, value, label }: { samples: { t: number; v: number }[]; value: number; label: string }) {
  if (samples.length < 2) return null;
  const t1 = samples[samples.length - 1]!.t;
  const vs = samples.filter(s => s.t > 0.3).map(s => s.v);
  const lo = Math.min(...vs, value),
    hi = Math.max(...vs, value);
  const y = (v: number) => Math.min(48, Math.max(0, 44 - (40 * (v - lo)) / (hi - lo || 1)));
  const x = (t: number) => (312 * t) / t1;
  return (
    <svg className={styles.spark} viewBox="0 0 312 48" role="img" aria-label={label}>
      <line x1="0" x2="312" y1={y(value)} y2={y(value)} />
      <polyline points={samples.map(s => `${x(s.t).toFixed(1)},${y(s.v).toFixed(1)}`).join(" ")} />
    </svg>
  );
}

/** Pressure coefficient along the model, suction upward as tunnel reports draw it. */
function TapChart({ taps }: { taps: Taps }) {
  const shown = taps.flatMap(t => [t.top, t.under]).filter((v): v is number => v !== null);
  if (shown.length < 8) return null;
  const sorted = [...shown].sort((a, b) => a - b);
  const top = Math.min(-1, sorted[Math.floor(sorted.length * 0.02)]!),
    bottom = 1;
  const x0 = taps[0]!.x,
    x1 = taps[taps.length - 1]!.x;
  const X = (x: number) => 24 + (288 * (x - x0)) / (x1 - x0),
    Y = (v: number) => 4 + (112 * (Math.max(top, Math.min(bottom, v)) - top)) / (bottom - top);
  const path = (side: "top" | "under") => {
    return taps
      .map((t, k) => {
        const v = t[side];
        if (v === null) return "";
        const joined = k > 0 && taps[k - 1]![side] !== null;
        return `${joined ? "L" : "M"}${X(t.x).toFixed(1)} ${Y(v).toFixed(1)}`;
      })
      .join("");
  };
  const ticks = [1, 0, ...(top < -3 ? [-2, -4, -6] : [-1, -2, -3])].filter(v => v >= top);
  return (
    <figure className={styles.taps}>
      <svg viewBox="0 0 312 120" role="img" aria-label="Pressure coefficient along the model, over the top and under the floor">
        {ticks.map(v => (
          <g key={v}>
            <line x1="24" x2="312" y1={Y(v)} y2={Y(v)} data-zero={v === 0 || undefined} />
            <text x="16" y={Y(v) + 3}>
              {String(v).replace("-", "−")}
            </text>
          </g>
        ))}
        <path d={path("top")} />
        <path className={styles.under} d={path("under")} />
      </svg>
      <figcaption>
        <span>
          C<sub>p</sub> along the model
        </span>
        <span>Top</span> <span className={styles.under}>Underside</span>
      </figcaption>
    </figure>
  );
}

// Stationary floor runs in BENCHMARK.md. Average each reading and its reported range over the four starts.
const checks = [
  ["Ahmed body 25°", "Cd", "0.268", "0.037", fmt(ahmedAt40[25][0], 3)],
  ["", "Cl", "0.338", "0.103", fmt(ahmedAt40[25][1], 3)],
  ["Ahmed body 35°", "Cd", "0.252", "0.043", fmt(ahmedAt40[35][0], 3)],
  ["", "Cl", "0.117", "0.168", fmt(ahmedAt40[35][1], 3)],
  ["Wing 0°", "Cd", "0.011", "0.003", "0.012"],
  ["Wing 4°, theory", "Cl", "0.294", "0.031", "0.300–0.315"],
  ["", "Cd", "0.016", "0.004", "0.017–0.018"],
  ["Wing 8°, theory", "Cl", "0.601", "0.054", "0.600–0.630"],
  ["", "Cd", "0.031", "0.007", "0.035–0.037"],
  ["Cube", "Cd", "1.11", "0.17", "1.05"],
  ["Disc", "Cd", "1.20", "0.12", "1.17"],
  ["Square plate", "Cd", "1.22", "0.14", "1.18–1.28"],
  ["Rod, end on", "Cd", "0.76", "0.10", "0.81–0.85"],
  ["Sphere, tripped", "Cd", "0.14", "0.02", "0.10–0.20"],
] as const;

/** Where the numbers come from: pressure along the model, loads by part, the grid, and how the solver does on published shapes. */
export function EngineeringData({ title, model, report, figures, vehicle, caution, onClose }: { title: string; model: Model; report: Report; figures: Figures | null; vehicle: boolean; caution: string; onClose: () => void }) {
  const { mesh } = report.laid ?? {};
  const { plan } = report;
  const over = figures && report.laid ? figures.q * (vehicle ? 1 : report.laid.area) : 1;
  const subtotal = figures && report.laid && withoutStilts(figures, report.laid.area);
  return (
    <aside className={styles.notes} aria-label="Engineering data">
      <div>
        <b>{title}</b>
        <button type="button" className={styles.tool} aria-label="Close" title="Close" onClick={onClose}>
          {icon("M7 7l10 10M17 7 7 17")}
        </button>
      </div>
      <div>
        <TapChart taps={report.taps} />
        {caution && <p>{caution}</p>}
        {figures && report.laid && (
          <>
            <table>
              <thead>
                <tr>
                  <th>Part</th>
                  <th>{vehicle ? "ClA m²" : "Cl"}</th>
                  <th>{vehicle ? "CdA m²" : "Cd"}</th>
                  <th>{vehicle ? "Share" : "Drag N"}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Whole model</td>
                  <td>{fmt((vehicle ? 1 : -1) * figures.down.value / over, vehicle ? 2 : 3)}</td>
                  <td>{fmt(figures.drag.value / over, vehicle ? 2 : 3)}</td>
                  <td>{vehicle ? "100%" : fmt(figures.drag.value, 1)}</td>
                </tr>
                {figures.parts.map(({ id, name, force }) => (
                  <tr key={id}>
                    <td>{name}</td>
                    <td>{fmt((vehicle ? -force[1] : force[1]) / over, vehicle ? 2 : 3)}</td>
                    <td>{fmt(force[0] / over, vehicle ? 2 : 3)}</td>
                    <td>{vehicle ? fmt((100 * -force[1]) / figures.down.value, 0) + "%" : fmt(force[0], 1)}</td>
                  </tr>
                ))}
                {subtotal && (
                  <tr>
                    <td>Sum without stilts</td>
                    <td>{fmt(subtotal[1], 3)}</td>
                    <td>{fmt(subtotal[0], 3)}</td>
                    <td>{fmt(subtotal[0] * over, 1)}</td>
                  </tr>
                )}
              </tbody>
            </table>
            <Spark samples={figures.history} value={figures.watched} label={vehicle ? "Downforce history in kilonewtons" : "Drag coefficient history"} />
            <p className={styles.caption}>{vehicle ? "Downforce" : "Drag coefficient"} as the flow develops. The line is the best estimate from every grid so far.</p>
          </>
        )}
        {report.readings.length > 0 && (
          <p>
            <b>What ± means.</b> Air Lab aims for a 90% range using how much the readings change as the grid gets finer and shifts around the model. All grids can share the same error. So far it has used {report.readings.length} {report.readings.length === 1 ? "grid" : "grids"}.
            {model.startsWith("Ahmed") && " The Body estimate leaves out the stilts on every grid and has its own range. Its grid weights can differ from the sum above. Both ranges can miss errors caused by restarting the wall model on each grid."}
          </p>
        )}
        {plan && report.cells > 0 && (
          <p>
            <b>Grid.</b> {(report.cells / 1e6).toFixed(1)}M cells in {plan.levels} levels, {mm(finest(plan))} at the finest, placed where the surface bends, near the road and in the wake.{" "}
            {Math.round(report.memory / 1e6)} MB for this grid, {Math.round(report.all / 1e6)} MB including the view, {Math.round(report.rate / 1e6)}M cell updates a second during the solve, Re {(plan.reynolds / 1e6).toFixed(1)}M, Mach{" "}
            {(plan.speed / 343).toFixed(2)}.
          </p>
        )}
        <p>
          <b>Solver.</b> Lattice Boltzmann (D3Q19) with a Spalart–Allmaras detached-eddy model: averaged turbulence at the wall, resolved eddies in the wake. A wall function carries the first two cells, with the pressure-gradient term that lets air slow, stall and separate.
          {vehicle ? " The road moves with the air and the wheels turn with it." : model.startsWith("Ahmed") ? " The floor is fixed, as in the tunnel." : ""}
          {mesh?.half ? " The model is mirrored about its centreline." : ""}
        </p>
        <p>
          <b>Vortices.</b> Liutex, the rotating part of the velocity gradient with shear removed. Boundary layers do not show; only turning air does.
        </p>
        <p>
          <b>How close are the results?</b> Each row averages four readings and their individual ranges. The Ahmed tests at 144 km/h exclude the stilts. The Body ranges covered 13 of 16 comparisons. They missed twice for 25° drag and once for 35° lift. The wing comparisons use theory.
        </p>
        <table>
          <thead>
            <tr>
              <th>Shape</th>
              <th>Load</th>
              <th>Air Lab</th>
              <th>Published</th>
            </tr>
          </thead>
          <tbody>
            {checks.map(([name, what, ours, error, theirs], k) => (
              <tr key={k}>
                <td>{name}</td>
                <td>{what}</td>
                <td>{ours}{error && <span className={styles.uncertainty}> ± {error}</span>}</td>
                <td>{theirs}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Lift on the 25° body looks close because errors cancel. On longer runs the air slows too much over the tail. At 35° the solver overpredicts lift and understates how much changing the angle matters.
        </p>
        <p>
          When the solve finishes, the view holds the final grid’s airflow. The load estimates combine readings from all grids.
        </p>
      </div>
    </aside>
  );
}
