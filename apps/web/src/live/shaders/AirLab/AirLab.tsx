import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useGpu } from "@/gpu";
import { watchShowcase } from "@/live/kit/showcase";
import styles from "./AirLab.module.css";
import { readFile } from "./build";
import { type Case, type Model, models, opening, published } from "./cases";
import { icon, Segmented, Slider } from "./Controls";
import { EngineeringData } from "./EngineeringData";
import { fmt, mm } from "./format";
import { finest, gridNames, plan, type Plan } from "./grid";
import { Legend, scaleOf } from "./Legend";
import { readLoads } from "./loads";
import { type Before, Metrics, Parts } from "./Metrics";
import { aim, orbit, views } from "./orbit";
import { type Field, fields, inFrame, type Lens, lenses, type Look, type Mark, type Plane, planeAt, planes, type Reading, type Region, regions } from "./renderer";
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
};
// Drawn before their words in the switch between views.
const lensIcons = { Airflow: glyph.airflow, Pressure: glyph.pressure, Vortices: glyph.vortices, Section: glyph.section };
const markNames = { high: "Strongest push", low: "Strongest pull", vortex: "Vortex" };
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

/** Moves each label to its place on the model. Labels near the edges go, and ones that would touch stack up. */
function placeLabels(host: HTMLDivElement | null, canvas: HTMLCanvasElement | null, places: { x: number; y: number }[]) {
  if (!host || !canvas) return;
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  const tops: { x: number; y: number }[] = [];
  places.forEach(({ x, y }, i) => {
    const label = host.children[i] as HTMLElement | undefined;
    if (!label) return;
    let top = y * h - 40;
    for (const t of tops) if (Math.abs(t.x - x * w) < 136 && Math.abs(t.y - top) < 40) top = t.y - 40;
    tops.push({ x: x * w, y: top });
    label.style.translate = `${x * w}px ${y * h}px`;
    label.style.setProperty("--lift", y * h - top + "px");
    label.toggleAttribute("data-flip", x > 0.72);
    label.toggleAttribute("data-on", inFrame({ x, y }) && top > 0.1 * h);
  });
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
  const [lens, setLens] = useState<Lens>("Pressure");
  // Each view remembers whether the air's path is drawn over it.
  const [streaked, setStreaked] = useState<Record<Lens, boolean>>({ Airflow: true, Pressure: false, Vortices: false, Section: false });
  const [before, setBefore] = useState<Before | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const labels = useRef<HTMLDivElement>(null);
  const cutting = lens === "Section";
  const [field, setField] = useState<Field>("Losses");
  const [plane, setPlane] = useState<Plane>("Cross");
  const [sweeping, sweep] = useState(false);
  // Until the slider is moved, the flow itself sets which vortices show.
  const [chosen, setStrength] = useState<number | null>(null);
  const [part, pick] = useState(-1);
  const [pointed, pointAt] = useState(-1);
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
  const imported = c.model === "Your model";
  const title = imported ? (c.name ?? c.model) : c.model;
  const vehicle = c.model === "Race car" || (imported && rolls);
  const figures = readLoads(report);
  const developing = figures?.developing ?? true;
  // How far through its start-up the air is, and whether the loads are past the worst of it.
  const travelled = laid && report.phase === "running" ? report.steps / laid.plan.through : 0;
  const progress = Math.min(1, travelled / (vehicle ? 3.5 : 9));
  const ready = travelled > (vehicle ? 1.5 : 5);
  const strength = chosen ?? Math.min(200, Math.max(2, report.swirl || 16));
  const look = { lens, streaks: streaked[lens], running: !paused, field, plane, strength, region, part: pointed < 0 ? part : pointed };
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
    Object.assign(live.current, { case: c, key, sweeping: sweeping && cutting });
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
        onMarks: setMarks,
        onPlace: places => placeLabels(labels.current, canvas.current, places),
        onSweep: tunnel => placeCut(cut.current, tunnel, live.current.look),
      }),
  });
  const unsupported = !!gpuError || status === "unsupported";
  useEffect(
    () =>
      orbit(canvas.current!, live, {
        onPoint(at) {
          if (!at) return setReading(null);
          tip.current?.style.setProperty("translate", `${at.x}px ${at.y}px`);
          // Low down it opens upward, clear of the controls.
          tip.current?.toggleAttribute("data-up", at.y > 0.5 * root.current!.clientHeight);
          tip.current?.toggleAttribute("data-left", at.x > 0.8 * root.current!.clientWidth);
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
  /** Runs what the sliders were left at, keeping the last run's loads to compare with. */
  function adjust() {
    if (figures && ready && JSON.stringify([draft.speed, draft.ride, draft.length, draft.grid]) !== JSON.stringify([c.speed, c.ride, c.length, c.grid])) setBefore({ case: c, figures });
    setCase(draft);
  }
  function forget() {
    setStrength(null);
    setBefore(null);
    pick(-1);
    pointAt(-1);
  }
  function turn(to: Partial<Case>) {
    setBefore(null);
    commit(now => ({ ...now, ...to }));
  }
  function choose(model: Model) {
    if (model === "Your model" && !c.raw) {
      file.current?.click();
      return;
    }
    asked.current++;
    setError("");
    forget();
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
    forget();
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

  const known = published[c.model];
  const spacing = laid ? finest(c.grid === draft.grid ? laid.plan : plan(laid.mesh, { speed: 1, grid: draft.grid, road: true, belt: true })) : 0;
  const caution = c.grid === 0 ? draftNote : report.sketchy ? sketchNote : report.thin.length ? thinNote : "";
  // Liutex and vorticity are both twice the core's angular speed.
  const turns = laid ? laid.plan.speed / laid.plan.length / (4 * Math.PI) : 0;
  const spin = strength * turns;
  const statusText =
    report.phase === "error"
      ? report.message
      : report.phase === "meshing"
        ? "Building the grid"
        : paused
          ? "Paused"
          : developing
            ? progress < 1
              ? `Settling, ${Math.round(100 * progress)}%`
              : "Settling, still moving"
            : "Steady";
  const sayMark = ({ kind, value }: Mark) => (kind === "vortex" ? `${fmt(value * turns, 0)} rev/s` : lens === "Pressure" ? `Cₚ ${value > 0 ? "+" : ""}${fmt(value, 1)}` : `${fmt(Math.max(0, value) * c.speed, 0)} km/h`);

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
      <div ref={labels} className={styles.marks} aria-hidden="true">
        {marks.map((m, i) => (
          <div key={m.kind + i}>
            <span>
              {lens === "Airflow" ? "Fastest air" : markNames[m.kind]}
              <b>{sayMark(m)}</b>
            </span>
          </div>
        ))}
      </div>
      <div ref={tip} className={styles.probe} data-on={!!reading || undefined} aria-hidden="true">
        {reading && (
          <>
            <b>{reading.part}</b>
            <span>
              Pressure <i>{fmt(reading.cp * 0.5 * 0.001225 * (c.speed / 3.6) ** 2, 2)} kPa</i>
            </span>
            <span>
              Cₚ <i>{fmt(reading.cp, 2)}</i>
            </span>
            <span>
              Speed <i>{Math.round(reading.speed * c.speed)} km/h</i>
            </span>
            <span>
              Energy lost <i>{fmt(100 * Math.min(1, Math.max(0, 1 - reading.head)), 0)}%</i>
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
            <Metrics
              figures={figures}
              wheeled={vehicle}
              known={known}
              before={before}
              now={c}
              rough={developing || report.sketchy || c.grid === 0}
              ready={ready}
              busy={!figures && !paused && report.phase !== "error"}
              progress={progress}
              status={statusText}
            />
            <div className={styles.side}>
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
              {figures && figures.parts.length > 1 && (
                <Parts figures={figures} wheeled={vehicle} thin={report.thin} note={thinNote} chosen={part} onPoint={pointAt} onChoose={id => pick(part === id ? -1 : id)} />
              )}
              {figures && caution && <p className={styles.caution}>{caution}</p>}
            </div>
          </header>
          <div className={styles.modeSwitch}>
            <Segmented label="Model" options={models} value={c.model} onSelect={choose} />
            {imported && (
              <div className={`${styles.pill} ${styles.place}`} role="group" aria-label="Model placement">
                <button type="button" onClick={() => turn({ up: (c.up + 1) % 3 })}>
                  Up <b>{"XYZ"[c.up]}</b>
                </button>
                <button type="button" onClick={() => turn({ turns: (c.turns + 1) % 4 })}>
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
            {cutting && (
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
              <Segmented label="View" options={lenses} icons={lensIcons} strong value={lens} onSelect={setLens} />
              {lens !== "Airflow" && (
                <button
                  type="button"
                  className={styles.toggle}
                  title="Show the air's path"
                  aria-pressed={streaked[lens]}
                  onClick={() => setStreaked({ ...streaked, [lens]: !streaked[lens] })}
                >
                  Streaks
                </button>
              )}
              <Segmented label="Camera" options={regions} value={region} onSelect={focus} />
              <Legend scale={scaleOf(lens, field, c.speed, spin, 60 * turns)} reading={reading} />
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
                onCommit={adjust}
              />
              {c.model === "Race car" && (
                <Slider label="Ride height" min={20} max={70} step={1} unit="mm" value={draft.ride} onChange={ride => setDraft({ ...draft, ride })} onCommit={adjust} />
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
                  onCommit={adjust}
                />
              )}
              {cutting && (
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
              {lens === "Vortices" && (
                <Slider
                  label="Hide slower than"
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
                onCommit={adjust}
              />
            </div>
          </footer>
          {details && <EngineeringData title={title} model={c.model} report={report} figures={figures} vehicle={vehicle} caution={figures ? caution : ""} onClose={() => explain(false)} />}
        </>
      )}
    </div>
  );
}
