import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useGpu } from "@/gpu";
import { watchShowcase } from "@/live/kit/showcase";
import styles from "./AirLab.module.css";
import { readFile } from "./build";
import { type Case, type Model, models, opening, published } from "./cases";
import { icon, Segmented, Slider } from "./Controls";
import { EngineeringData } from "./EngineeringData";
import { fmt, miss, mm, range } from "./format";
import { finest, gridNames, plan, type Plan } from "./grid";
import { readLoads } from "./loads";
import { aim, orbit, views } from "./orbit";
import { type Field, fields, type Look, type Plane, planeAt, planes, type Reading, type Region, regions } from "./renderer";
import { type Live, type Report, startAirLab } from "./session";
import { StillModel } from "./StillModel";

const glyph = {
  airflow: "M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7a2.5 2.5 0 1 1-2.5 2.5",
  pressure: "M12 3c4 4.5 6 7.7 6 10.500a6 6 0 0 1-12 0C6 10.7 8 7.5 12 3M9.5 14a2.5 2.5 0 0 0 2.5 2.5",
  vortices: "M12 12c0-1 1.5-1 1.5.5S11.5 15 10 14s-1.5-4 1-5 6 .5 6 4-3.5 6-7 5.500S4 15 4.5 11 9 4 13.5 4.5 20 8 20 12",
  section: "M4 7l8-4 8 4v10l-8 4-8-4zM12 3v18",
  play: "M8 5.500v13l10.5-6.500z",
  hold: "M9 6v12M15 6v12",
  restart: "M4.5 5v5h5M5 10a8 8 0 1 1 .9 6",
  open: "M12 15V4m-4 4 4-4 4 4M5 15v4h14v-4",
  data: "M4 19V5m0 14h16M8 15l3.5-5 3 3L20 6",
  down: "M12 4v16m-6-6 6 6 6-6",
  along: "M4 12h16m-6-6 6 6-6 6",
  up: "M12 20V4m-6 6 6-6 6 6",
};
const layerNames = [
  ["airflow", "Airflow", "Streaks carried by the solved flow, coloured by speed"],
  ["pressure", "Pressure", "Surface pressure over the whole model"],
  ["vortices", "Vortices", "Tubes of rotating air, coloured by which way they turn"],
  ["section", "Section", "A cut through the flow"],
] as const;
const pressureScale = ["Cₚ −2.5", "spectrum", "+1", "Pressure coefficient, relative to the free stream"] as const;
const sectionScales = {
  Cp: pressureScale,
  Speed: ["Speed 1.5× U", "velocity", "−0.2×", "Streamwise speed over the inlet speed. Red includes reversed flow."],
  Losses: ["Cₚ₀ 1", "total", "0", "Total pressure coefficient. 1 is undisturbed air; lower values are energy lost to wakes and vortex cores."],
  Spin: null,
} as const;
const flowScale = ["Speed 1.5× U", "velocity", "−0.2×", "Local speed over the inlet speed. Red includes reversed flow."] as const;
// Where each section opens, over the model's more telling half.
const cuts: Record<Plane, number> = { Side: 0.02, Top: 0.06, Cross: 0.62 };

const thinNote = "Some parts are thinner than three cells, so their loads are rough. Raise Detail.";
const sketchNote = "Most of this model is thinner than three cells. Read its loads as a sketch only, and raise Detail.";
const draftNote = "Draft is for seeing the air move. Raise Detail before reading the loads.";
const matches = (query: string) => typeof matchMedia === "function" && matchMedia(query).matches;
const idle: Report = { key: "", phase: "meshing", cells: 0, samples: [], steps: 0, rate: 0, memory: 0, taps: [], swirl: 0, thin: [], sketchy: false };

/** Writes the section's place onto its slider, which moves every frame while it sweeps. */
function placeCut(slider: HTMLInputElement | null, tunnel: Plan | undefined, look: Look) {
  if (!slider) return;
  slider.value = String(look.position);
  slider.style.setProperty("--amount", 100 * look.position + "%");
  const at = tunnel ? { Side: "z ", Top: "y ", Cross: "x " }[look.plane] + fmt(planeAt(tunnel, look.plane, look.position), 2) : "";
  slider.setAttribute("aria-valuetext", at + " m");
  slider.closest("label")!.querySelector("output")!.firstElementChild!.textContent = at;
}

/** A wind tunnel for any closed shape: it solves the air around the model on the GPU and reads off its loads. */
export function AirLab() {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const cut = useRef<HTMLInputElement>(null);
  const [coarse] = useState(() => matches("(pointer: coarse)"));
  const [c, setCase] = useState<Case>(() => ({ model: "Race car", ...opening("Race car", coarse), ride: 40, up: 1, turns: 0, length: 1 }));
  // The committed case drives the solver; the draft follows sliders while they move.
  const [draft, setDraft] = useState(c);
  const [runs, restart] = useState(0);
  const [region, setRegion] = useState<Region>("Whole");
  const [layers, setLayers] = useState({ airflow: true, pressure: true, vortices: false, section: false });
  const [field, setField] = useState<Field>("Losses");
  const [plane, setPlane] = useState<Plane>("Cross");
  const [sweeping, sweep] = useState(false);
  // Until the slider is moved, the flow itself sets which vortices show.
  const [chosen, setStrength] = useState<number | null>(null);
  const [part, pick] = useState(-1);
  const [paused, pause] = useState(() => matches("(prefers-reduced-motion: reduce)"));
  const [details, explain] = useState(false);
  const [latest, setReport] = useState<Report>(idle);
  const [reading, setReading] = useState<Reading | null>(null);
  const [error, setError] = useState("");
  // Whether the imported model rolls. It holds while the grid is rebuilt, as the speed range hangs on it.
  const [rolls, setRolls] = useState(false);
  const asked = useRef(0);

  const key = JSON.stringify([c.model, c.ride, c.speed, c.grid, c.name, c.up, c.turns, c.length, runs]);
  // Numbers solved for another setup are never shown for this one.
  const report = latest.key === key ? latest : idle;
  const { laid } = report;
  const strength = chosen ?? Math.min(200, Math.max(2, report.swirl || 16));
  const look = { ...layers, running: !paused, field, plane, strength, region, part };
  const [first] = useState((): Live => ({
    case: c,
    key,
    view: { ...views.Whole },
    look: { ...look, position: cuts.Cross },
    pointer: null,
    showing: false,
    sweeping: false,
  }));
  const live = useRef(first);
  useLayoutEffect(() => {
    Object.assign(live.current, { case: c, key, sweeping: sweeping && layers.section });
    Object.assign(live.current.look, look);
    placeCut(cut.current, laid?.plan, live.current.look);
  });
  useLayoutEffect(() => watchShowcase(root.current!, showing => (live.current.showing = showing)), []);
  const { status, error: gpuError } = useGpu(canvas, {
    label: "Air Lab",
    features: ["shader-f16", "timestamp-query"],
    maxLimits: ["maxStorageBufferBindingSize", "maxBufferSize", "maxStorageBuffersPerShaderStage"],
    start: session =>
      startAirLab(session, live, {
        onReport(next) {
          setReport(next);
          if (next.laid) setRolls(!!next.laid.mesh.axles);
        },
        onProbe: setReading,
        onSweep: tunnel => placeCut(cut.current, tunnel, live.current.look),
      }),
  });
  const unsupported = !!gpuError || status === "unsupported";
  useEffect(
    () =>
      orbit(canvas.current!, live, {
        onPoint(at) {
          if (at) tip.current?.style.setProperty("translate", `${at.x}px ${at.y}px`);
          else setReading(null);
        },
        onPlay: () => pause(p => !p),
      }),
    [],
  );
  useEffect(() => {
    if (!details) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && explain(false);
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [details]);

  function focus(next: Region) {
    setRegion(next);
    aim(live.current.view, next);
  }
  function cutAt(position: number) {
    live.current.look.position = position;
    placeCut(cut.current, laid?.plan, live.current.look);
  }
  function commit(next: (now: Case) => Case) {
    setDraft(next);
    setCase(next);
  }
  function choose(model: Model) {
    if (model === "Your model" && !c.raw) {
      file.current?.click();
      return;
    }
    asked.current++;
    setError("");
    setStrength(null);
    commit(now => ({ ...now, model, ...opening(model, coarse) }));
    focus("Whole");
  }
  async function load(f: File) {
    const mine = ++asked.current;
    setError("");
    const read = await readFile(f);
    // A model picked or dropped since then wins.
    if (mine !== asked.current) return;
    if (!("opened" in read)) return setError("error" in read ? read.error : "");
    setStrength(null);
    setRolls(false);
    // Two files may share a name, so a load always counts as a new run.
    restart(n => n + 1);
    commit(now => ({ ...now, model: "Your model", name: f.name, ...read.opened, ...opening("Your model", coarse) }));
    focus("Whole");
  }

  const onDrop = useEffectEvent((f: File | undefined) => {
    if (f && !unsupported) void load(f);
  });
  // A file let go of anywhere on the card is a model. The browser would leave the page to open it.
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      onDrop(e.dataTransfer?.files[0]);
    };
    const on = root.current!;
    on.addEventListener("dragover", over);
    on.addEventListener("drop", drop);
    return () => {
      on.removeEventListener("dragover", over);
      on.removeEventListener("drop", drop);
    };
  }, []);

  const imported = c.model === "Your model";
  const title = imported ? (c.name ?? c.model) : c.model;
  const vehicle = c.model === "Race car" || (imported && rolls);
  const figures = readLoads(report);
  const developing = figures?.developing ?? true;
  const known = published[c.model];
  const most = Math.max(...(figures?.parts.map(p => Math.abs(p.share)) ?? []), 1e-9);
  const spacing = laid ? finest(c.grid === draft.grid ? laid.plan : plan(laid.mesh, { speed: 1, grid: draft.grid, road: true, belt: true })) : 0;
  const caution = c.grid === 0 ? draftNote : report.sketchy ? sketchNote : report.thin.length ? thinNote : "";
  // One legend for the layer that carries colour.
  const scale = layers.section ? sectionScales[field] : layers.pressure ? pressureScale : layers.vortices ? null : flowScale;
  // Liutex is twice the core's angular speed.
  const spin = laid ? (strength * laid.plan.speed) / laid.plan.length / (4 * Math.PI) : 0;
  const travelled = laid ? report.steps / laid.plan.through : 0;
  const statusText =
    report.phase === "error"
      ? report.message
      : report.phase === "meshing"
        ? "Building the grid"
        : figures?.drift == null
          ? "Flow developing"
          : `${developing ? "Settling" : "Steady"}, loads moving ${fmt(Math.max(0.1, figures.drift * 100), 1)}%`;
  const instruments = vehicle
    ? ([
        ["Downforce", figures && figures.down / 1000, 16, "kN", glyph.down, 2],
        ["Drag", figures && figures.drag / 1000, 5, "kN", glyph.along, 2],
      ] as const)
    : ([
        ["Drag", figures && figures.cd, 0.6, "Cd", glyph.along, 3],
        ["Lift", figures && figures.cl, 0.6, "Cl", glyph.up, 3],
      ] as const);

  return (
    <div ref={root} className={styles.root} role="region" aria-label="Air Lab, a 3D wind tunnel" data-unsupported={unsupported || undefined}>
      <canvas
        ref={canvas}
        tabIndex={unsupported ? -1 : 0}
        aria-label="Flow around the model. Drag or use arrows to orbit, Shift-drag to pan, pinch or use plus and minus to zoom. Home resets the camera. Space pauses."
      />
      {unsupported && <StillModel className={styles.still!} />}
      <input
        ref={file}
        type="file"
        accept=".stl"
        aria-label="STL model"
        hidden
        onChange={e => {
          const f = e.currentTarget.files?.[0];
          // The same file can be picked again after it is changed on disk.
          e.currentTarget.value = "";
          if (f) void load(f);
        }}
      />
      <div ref={tip} className={styles.probe} data-on={!!reading || undefined} aria-hidden="true">
        {reading && (
          <>
            <b>{reading.part}</b>
            <span>
              C<sub>p</sub> <i>{fmt(reading.cp, 2)}</i>
            </span>
            <span>
              <i>{Math.round(reading.speed * c.speed)}</i> km/h
            </span>
            <span>
              C<sub>p0</sub> <i>{fmt(reading.head, 2)}</i>
            </span>
          </>
        )}
      </div>
      {unsupported ? (
        <p className={styles.unsupported} role="status">
          Air Lab solves the air on your GPU, which needs WebGPU. Open it in a current Chrome, Edge or Safari.
        </p>
      ) : (
        <>
          <header>
            <div>
              <div className={styles.instruments} aria-busy={(!figures && !paused && report.phase !== "error") || undefined}>
                {instruments.map(([name, value, max, unit, path, digits]) => (
                  <div key={name} role="group" aria-label={name}>
                    <div className={styles.label}>
                      {icon(path)}
                      {name}
                    </div>
                    <strong data-pending={value === null || developing || report.sketchy || c.grid === 0 || undefined}>
                      {value === null ? "—" : fmt(value, digits)} <small>{unit}</small>
                    </strong>
                    <div className={styles.meter}>
                      <span style={{ transform: `scaleX(${Math.min(1, Math.abs(value ?? 0) / max)})` }} />
                    </div>
                  </div>
                ))}
              </div>
              <div className={styles.estimate}>
                {vehicle ? (
                  <>
                    L/D <span className={styles.figure}>{figures ? fmt(figures.down / figures.drag, 2) : "—"}</span> · Front{" "}
                    <span className={styles.figure}>{figures?.balance != null ? fmt(figures.balance * 100, 0) + "%" : "—"}</span>
                    <span className={styles.areas}>
                      {" "}
                      · C<sub>l</sub>A <span className={styles.figure}>{figures ? fmt(figures.down / figures.q, 2) : "—"}</span> · C<sub>d</sub>A{" "}
                      <span className={styles.figure}>{figures ? fmt(figures.drag / figures.q, 2) : "—"}</span> m²
                    </span>
                  </>
                ) : known ? (
                  <span title={known.from}>
                    {known.theory ? "Theory" : "Published"} C<sub>d</sub> <span className={styles.figure}>{range(known.cd, 3)}</span>
                    {known.cl && (
                      <>
                        {" "}
                        · C<sub>l</sub> <span className={styles.figure}>{range(known.cl, 3)}</span>
                      </>
                    )}
                    {figures && !developing && (
                      <>
                        {" "}
                        · {miss(known.cd, figures.cd)}
                        {known.cl && ` and ${miss(known.cl, figures.cl)}`}
                      </>
                    )}
                  </span>
                ) : (
                  <>
                    A <span className={styles.figure}>{laid ? fmt(laid.area, 3) : "—"}</span> m² · Re{" "}
                    <span className={styles.figure}>{laid ? (laid.plan.reynolds / 1e6).toFixed(1) + "M" : "—"}</span>
                  </>
                )}
                <div className={styles.status} role="status">
                  <span className={styles.run}>
                    <span style={{ transform: `scaleX(${report.phase === "running" ? Math.min(1, travelled / (vehicle ? 2.5 : 7)) : 0})` }} />
                  </span>
                  {statusText}
                </div>
              </div>
              {figures && figures.parts.length > 1 && (
                <ul className={styles.split} aria-label={vehicle ? "Downforce by part, kilonewtons" : "Drag coefficient by part"} onPointerLeave={() => pick(-1)}>
                  {figures.parts.map(({ id, name, share }) => {
                    const thin = report.thin.includes(id);
                    return (
                      <li key={id} data-on={part === id || undefined} onPointerEnter={() => pick(id)}>
                        <span data-thin={thin || undefined} title={thin ? thinNote : undefined}>
                          {name}
                        </span>
                        <span className={styles.bar}>
                          <span data-lift={share < 0 || undefined} style={{ transform: `scaleX(${Math.abs(share) / most})` }} />
                        </span>
                        <span className={styles.figure}>{fmt(share, vehicle ? 2 : 3)}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {figures && caution && <p className={styles.caution}>{caution}</p>}
            </div>
            <div className={`${styles.pill} ${styles.tools}`}>
              <button type="button" className={styles.tool} aria-label={paused ? "Run solver" : "Hold solver"} title={paused ? "Run" : "Hold"} onClick={() => pause(!paused)}>
                {icon(paused ? glyph.play : glyph.hold)}
              </button>
              <button type="button" className={`${styles.tool} ${styles.restart}`} aria-label="Restart from still air" title="Restart" onClick={() => restart(runs + 1)}>
                {icon(glyph.restart)}
              </button>
              <button type="button" className={styles.tool} aria-label="Open an STL model" title="Open STL" onClick={() => file.current?.click()}>
                {icon(glyph.open)}
              </button>
              <button type="button" className={styles.tool} aria-label="Engineering data" aria-expanded={details} title="Engineering data" onClick={() => explain(!details)}>
                {icon(glyph.data)}
              </button>
            </div>
          </header>
          <div className={styles.modeSwitch}>
            <Segmented label="Model" options={models} value={c.model} onSelect={choose} />
            {imported && (
              <div className={`${styles.pill} ${styles.place}`} role="group" aria-label="Model placement">
                <button type="button" onClick={() => commit(now => ({ ...now, up: (now.up + 1) % 3 }))}>
                  Up <b>{"XYZ"[c.up]}</b>
                </button>
                <button type="button" onClick={() => commit(now => ({ ...now, turns: (now.turns + 1) % 4 }))}>
                  Turn 90°
                </button>
                <button type="button" onClick={() => file.current?.click()}>
                  Replace
                </button>
                {laid && <span title={vehicle ? "The road moves and the wheels turn" : "The road stands still"}>{vehicle ? `${2 * laid.mesh.rotors.length} wheels` : "No wheels found"}</span>}
              </div>
            )}
          </div>
          {error && (
            <div className={styles.error} role="alert">
              {error}
            </div>
          )}
          <footer>
            {layers.section && (
              <div className={styles.cut}>
                <Segmented label="Section shows" options={fields} value={field} onSelect={setField} />
                <Segmented
                  label="Section plane"
                  options={planes}
                  value={plane}
                  onSelect={next => {
                    setPlane(next);
                    live.current.look.position = cuts[next];
                  }}
                />
              </div>
            )}
            <div className={styles.meta}>
              <Segmented label="Camera" options={regions} value={region} onSelect={focus} />
              <div className={styles.layers} role="group" aria-label="Layers">
                {layerNames.map(([id, name, hint]) => (
                  <button type="button" key={id} className={styles.toggle} aria-label={name} aria-pressed={layers[id]} title={hint} onClick={() => setLayers({ ...layers, [id]: !layers[id] })}>
                    {icon(glyph[id])}
                    <span>{name}</span>
                  </button>
                ))}
              </div>
              {scale ? (
                <div className={styles.scale} title={scale[3]}>
                  {scale[0]} <span className={styles.spectrum} data-scale={scale[1]} /> {scale[2]}
                </div>
              ) : (
                <div className={`${styles.scale} ${styles.rotation}`} title="Rotation about the stream, seen from behind the model">
                  <span>↻</span> From behind <span>↺</span>
                </div>
              )}
            </div>
            <div className={styles.inputs}>
              <Slider
                label="Air speed"
                min={vehicle ? 100 : 36}
                max={vehicle ? 340 : 252}
                step={4}
                unit="km/h"
                value={draft.speed}
                onChange={speed => setDraft({ ...draft, speed })}
                onCommit={() => setCase(draft)}
              />
              {c.model === "Race car" && (
                <Slider label="Ride height" min={20} max={70} step={1} unit="mm" value={draft.ride} onChange={ride => setDraft({ ...draft, ride })} onCommit={() => setCase(draft)} />
              )}
              {imported && (
                <Slider
                  label="Model length"
                  min={-1}
                  max={1.2}
                  step={0.01}
                  unit="m"
                  shown={fmt(draft.length, 2)}
                  value={Math.log10(draft.length)}
                  onChange={v => setDraft({ ...draft, length: 10 ** v })}
                  onCommit={() => setCase(draft)}
                />
              )}
              {layers.section && (
                <div className={styles.sweep}>
                  <label>
                    <span className={styles.setting}>
                      {plane} position
                      <output>
                        <b />
                        <span>m</span>
                      </output>
                    </span>
                    <input
                      ref={cut}
                      type="range"
                      aria-label={plane + " position"}
                      min={0}
                      max={1}
                      step={0.002}
                      defaultValue={cuts.Cross}
                      onChange={e => {
                        sweep(false);
                        cutAt(Number(e.currentTarget.value));
                      }}
                    />
                  </label>
                  <button type="button" className={styles.tool} aria-label={sweeping ? "Stop sweeping" : "Sweep the section"} title={sweeping ? "Stop" : "Sweep"} onClick={() => sweep(!sweeping)}>
                    {icon(sweeping ? glyph.hold : glyph.play)}
                  </button>
                </div>
              )}
              {layers.vortices && (
                <Slider
                  label="Slowest vortex"
                  min={0.3}
                  max={2.3}
                  step={0.01}
                  unit="rev/s"
                  shown={fmt(spin, spin < 10 ? 1 : 0)}
                  value={Math.log10(strength)}
                  onChange={v => setStrength(10 ** v)}
                />
              )}
              <Slider
                label="Detail"
                min={0}
                max={3}
                step={1}
                unit={spacing ? mm(spacing) : ""}
                shown={gridNames[draft.grid]}
                value={draft.grid}
                onChange={grid => setDraft({ ...draft, grid })}
                onCommit={() => setCase(draft)}
              />
            </div>
          </footer>
          {details && <EngineeringData title={title} model={c.model} report={report} figures={figures} vehicle={vehicle} caution={figures ? caution : ""} onClose={() => explain(false)} />}
        </>
      )}
    </div>
  );
}
