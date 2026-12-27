import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useGpu } from "@/gpu";
import { watchShowcase } from "@/live/kit/showcase";
import styles from "./AirLab.module.css";
import { readFile } from "./build";
import { type Case, type Model, models, openingSpeed, published, topDetail } from "./cases";
import { icon, Segmented, Slider } from "./Controls";
import { EngineeringData } from "./EngineeringData";
import { fmt, mm } from "./format";
import { finest, gridNames, measures, type Plan } from "./grid";
import { Legend, scaleOf } from "./Legend";
import { readLoads, withoutStilts } from "./loads";
import { Menu } from "./Menu";
import { type Before, Metrics } from "./Metrics";
import { aim, orbit, views } from "./orbit";
import { Progress } from "./Progress";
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
  camera: "M4 8h3.5L9 5.500h6L16.500 8H20v11H4zM12 16.500a3.250 3.250 0 1 0 0-6.500a3.250 3.250 0 0 0 0 6.500",
  tune: "M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m8 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  upload: "M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5",
  data: "M4 19V5m0 14h16M8 15l3.5-5 3 3L20 6",
};
// Drawn before their words in the switch between views.
const lensIcons = { Airflow: glyph.airflow, Pressure: glyph.pressure, Vortices: glyph.vortices, Section: glyph.section };
const hints: Record<Model, string> = {
  "Race car": "Open wheels, moving road",
  "Ahmed 25°": "Checked against wind tunnels",
  "Ahmed 35°": "Same body, steeper tail",
  Wing: "Checked against theory",
  Sphere: "Checked against wind tunnels",
  "Your model": "",
};
const planeNames: Record<Plane, string> = { Side: "From the side", Top: "From above", Cross: "Across the flow" };
const markNames = { high: "Strongest push", low: "Strongest pull", vortex: "Vortex" };
// Where each section opens, over the model's more telling half.
const cuts: Record<Plane, number> = { Side: 0.02, Top: 0.06, Cross: 0.62 };

const thinNote = "Some parts are thinner than three cells, so their loads are rough. Raise Detail.";
const sketchNote = "Most of this model is thinner than three cells. Read its loads as a sketch only, and raise Detail.";
const carNote = "Air Lab has no tunnel data for this model. Even differences between setups can be wrong.";
const fastNote = "This is outside the speeds and sizes checked against tunnels, so the ± may be too narrow.";
const matches = (query: string) => typeof matchMedia === "function" && matchMedia(query).matches;
const idle: Report = { key: "", phase: "meshing", cells: 0, samples: [], readings: [], done: false, rate: 0, share: 0, left: null, memory: 0, all: 0, taps: [], swirl: 0, thin: [], sketchy: false };

/** Writes the section's place onto its slider, which moves every frame while it sweeps. */
function placeCut(slider: HTMLInputElement | null, tunnel: Plan | undefined, look: Look) {
  if (!slider) return;
  slider.value = String(look.position);
  slider.style.setProperty("--amount", 100 * look.position + "%");
  const at = tunnel ? { Side: "z ", Top: "y ", Cross: "x " }[look.plane] + fmt(planeAt(tunnel, look.plane, look.position), 2) : "";
  slider.setAttribute("aria-valuetext", at + " m");
  slider.closest("label")!.querySelector("output")!.firstElementChild!.textContent = at;
}

/** Moves each label to its place on the model. Labels near the edges or under the words at the top go, and ones that would touch stack up. */
function placeLabels(host: HTMLDivElement | null, canvas: HTMLCanvasElement | null, places: { x: number; y: number }[]) {
  if (!host || !canvas) return;
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  const tops: { x: number; y: number }[] = [];
  const header = (w < 560 ? 184 : 136) - host.offsetTop;
  places.forEach(({ x, y }, i) => {
    const label = host.children[i] as HTMLElement | undefined;
    if (!label) return;
    let top = Math.min(y * h - 40, Math.max(header + 40, 0.3 * h));
    for (const t of tops) if (Math.abs(t.x - x * w) < 136 && Math.abs(t.y - top) < 40) top = t.y - 40;
    tops.push({ x: x * w, y: top });
    label.style.translate = `${x * w}px ${y * h}px`;
    label.style.setProperty("--lift", y * h - top + "px");
    label.toggleAttribute("data-flip", x > 0.72 || (x < 0.5 && x * w > 120));
    label.toggleAttribute("data-on", inFrame({ x, y }) && top >= header);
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
  // Until the user sets the detail, the climb goes as far as it can in about a minute.
  const [auto, setAuto] = useState(true);
  const [sharpness] = useState((): [number, number] => [1, 2]);
  const [c, setCase] = useState<Case>(() => ({ model: "Race car", speed: openingSpeed("Race car"), grid: topDetail("Race car", coarse), ride: 40, up: 1, turns: 0, length: 1 }));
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
  const [panel, setPanel] = useState<"settings" | "data" | null>(null);
  const details = panel === "data";
  const tools = useRef<HTMLDivElement>(null);
  const [latest, setReport] = useState<Report>(idle);
  const [reading, setReading] = useState<Reading | null>(null);
  const [error, setError] = useState("");
  // Whether the imported model rolls. It holds while the grid is rebuilt, as the speed range hangs on it.
  const [rolls, setRolls] = useState(false);
  const asked = useRef(0);

  const shape = JSON.stringify([c.model, c.ride, c.grid, c.name, c.up, c.turns, c.length, runs]);
  const key = shape + c.speed;
  // Numbers solved for another setup are never shown for this one.
  const report = latest.key === key || latest.final ? latest : idle;
  const { laid } = report;
  const imported = c.model === "Your model";
  const title = imported ? (c.name ?? c.model) : c.model;
  const vehicle = c.model === "Race car" || (imported && rolls);
  const figures = readLoads(report);
  const { done } = report;
  // One grid's loads can be far out, so they are only compared once a second agrees.
  const ready = report.readings.length > 1;
  // A part the model no longer has, as after it is turned, picks out nothing.
  const wanted = pointed < 0 ? part : pointed;
  const lit = laid && !laid.mesh.names[wanted] ? -1 : wanted;
  const strength = chosen ?? Math.min(200, Math.max(2, report.swirl || 16));
  const look = { lens, streaks: streaked[lens], running: !paused, field, plane, strength, region, part: lit };
  const [first] = useState((): Live => ({
    case: c,
    key,
    shape,
    runs,
    view: { ...views.Whole },
    look: { ...look, position: cuts.Cross },
    pointer: null,
    showing: false,
    sweeping: false,
    brief: auto,
  }));
  const live = useRef(first);
  useLayoutEffect(() => {
    Object.assign(live.current, { case: c, key, shape, runs, sweeping: sweeping && cutting, brief: auto });
    Object.assign(live.current.look, look);
    placeCut(cut.current, laid?.plan, live.current.look);
  });
  useLayoutEffect(() => watchShowcase(root.current!, showing => (live.current.showing = showing)), []);
  const { status, error: gpuError } = useGpu(canvas, {
    label: "Air Lab",
    features: ["timestamp-query"],
    maxLimits: ["maxStorageBufferBindingSize", "maxBufferSize", "maxStorageBuffersPerShaderStage"],
    dpr: sharpness,
    start: session =>
      startAirLab(session, live, sharpness, {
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
    if (!panel) return;
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      tools.current?.querySelector<HTMLButtonElement>("[aria-expanded=true]")?.focus({ preventScroll: true });
      setPanel(null);
    };
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || tools.current?.contains(e.target)) return;
      const sheet = root.current?.querySelector(details ? "aside" : "[data-open]");
      if (!sheet?.contains(e.target)) setPanel(null);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [panel, details]);

  function focus(next: Region) {
    setRegion(next);
    aim(live.current.view, next);
  }
  function setDetail(grid: number) {
    setAuto(grid < 0);
    setDraft({ ...draft, grid: grid < 0 ? topDetail(c.model, coarse) : grid });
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
    pick(-1);
    commit(now => ({ ...now, ...to }));
  }
  /** Where a model opens. Detail set by hand carries over to it. */
  const opened = (model: Model, now: Case) => ({ speed: openingSpeed(model), grid: live.current.brief ? topDetail(model, coarse) : now.grid });
  function choose(model: Model) {
    asked.current++;
    setError("");
    forget();
    commit(now => ({ ...now, model, ...opened(model, now) }));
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
    commit(now => ({ ...now, model: "Your model", name: f.name, ...read.opened, ...opened("Your model", now) }));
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

  const known = c.speed === openingSpeed(c.model) ? published[c.model] : undefined;
  const spacing = report.plan && c.grid === draft.grid ? finest(report.plan) : laid ? measures(laid.mesh, draft.grid, laid.plan.road).cell : 0;
  // What the checks cover: half a Reynolds number of the smallest to twice the largest, and air that hardly compresses.
  const checked = !laid || (laid.plan.reynolds > 7e4 && laid.plan.reynolds < 6e6 && laid.plan.speed < 100);
  const warnings = [
    (report.sketchy || report.thin.length > 0) && { label: "Thin parts · Check detail", text: report.sketchy ? sketchNote : thinNote },
    !checked && { label: "Outside test range", text: fastNote },
    (vehicle || imported) && { label: "No tunnel data", text: carNote },
  ].filter(w => !!w);
  const caution = warnings.map(w => w.text).join(" ");
  // Liutex and vorticity are both twice the core's angular speed.
  const turns = laid ? laid.plan.speed / laid.plan.length / (4 * Math.PI) : 0;
  const spin = strength * turns;
  const [stage, words] =
    report.phase === "error"
      ? (["still", report.message ?? ""] as const)
      : report.phase === "meshing"
        ? (["building", laid ? "Building the grid" : "Loading the model"] as const)
        : paused
          ? (["still", "Paused"] as const)
          : done
            ? (["steady", "Complete"] as const)
            : (["settling", report.readings.length > 1 ? "Refining" : "Solving"] as const);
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
          <div className={styles.hud}>
            <Metrics
              figures={figures}
              wheeled={vehicle}
              known={known}
              bodyOnly={known?.body && figures && laid ? withoutStilts(figures, laid.area) : null}
              before={before}
              now={c}
              rough={!done || report.sketchy}
              ready={ready}
              busy={!figures && !paused && report.phase !== "error"}
              thin={report.thin}
              note={thinNote}
              chosen={part}
              onPoint={pointAt}
              onChoose={id => pick(part === id ? -1 : id)}
            />
            <div className={styles.subject}>
              <div className={`${styles.pill} ${styles.named}`}>
                <Menu
                  label="Model"
                  value={c.model}
                  options={models.filter(m => m !== "Your model" || c.raw).map(m => (m === "Your model" ? { value: m, text: c.name } : { value: m, hint: hints[m] }))}
                  onSelect={choose}
                />
                <button type="button" className={styles.upload} title="Open an STL or drop it anywhere" aria-label="Open an STL" onClick={() => file.current?.click()}>
                  {icon(glyph.upload)} <span>Open STL</span>
                </button>
              </div>
              {imported && (
                <div className={styles.place} role="group" aria-label="Model placement">
                  <button type="button" onClick={() => turn({ up: (c.up + 1) % 3 })}>
                    Up <b>{"XYZ"[c.up]}</b>
                  </button>
                  <button type="button" onClick={() => turn({ turns: (c.turns + 1) % 4 })}>
                    Turn 90°
                  </button>
                  {laid && <span title={vehicle ? "The road moves and the wheels turn" : "The road stands still"}>{vehicle ? `${2 * laid.mesh.rotors.length} wheels` : "No wheels found"}</span>}
                </div>
              )}
            </div>
            <div className={styles.solver}>
              <div ref={tools} className={`${styles.pill} ${styles.tools}`}>
                <button type="button" className={`${styles.tool} ${styles.tune}`} aria-label="Tunnel settings" aria-expanded={panel === "settings"} onClick={() => setPanel(panel === "settings" ? null : "settings")}>
                  {icon(glyph.tune)}
                </button>
                <button type="button" className={styles.tool} aria-label={paused ? "Run solver" : "Hold solver"} title={paused ? "Run" : "Hold"} onClick={() => pause(!paused)}>
                  {icon(paused ? glyph.play : glyph.hold)}
                </button>
                <button type="button" className={styles.tool} aria-label="Restart from still air" title="Restart"
                  onClick={() => {
                    restart(runs + 1);
                  }}
                >
                  {icon(glyph.restart)}
                </button>
                <button type="button" className={styles.tool} aria-label="Engineering data" aria-expanded={details} title="Engineering data" onClick={() => setPanel(details ? null : "data")}>
                  {icon(glyph.data)}
                </button>
              </div>
              {report.phase !== "error" && <Progress stage={stage} words={words} share={report.share} left={report.left} />}
              {figures && warnings.length > 0 && <button type="button" className={styles.caution} title={caution} onClick={() => setPanel("data")}>
                {warnings[0]!.label}
              </button>}
            </div>
            {(error || report.phase === "error") && <div className={styles.error} role="alert">{error || words}</div>}
            <div className={styles.view}>
              {cutting && (
                <div className={`${styles.pill} ${styles.context}`}>
                  <Menu label="Section shows" up value={field} options={fields.map(value => ({ value }))} onSelect={setField} />
                  <Menu
                    label="Section plane"
                    up
                    value={plane}
                    options={planes.map(value => ({ value, hint: planeNames[value] }))}
                    onSelect={next => {
                      setPlane(next);
                      live.current.look.position = cuts[next];
                    }}
                  />
                  <label>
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
                    <output>
                      <b />
                      <span>m</span>
                    </output>
                  </label>
                  <button type="button" className={styles.tool} aria-label={sweeping ? "Stop sweeping" : "Sweep the section"} title={sweeping ? "Stop" : "Sweep"} onClick={() => sweep(!sweeping)}>
                    {icon(sweeping ? glyph.hold : glyph.play)}
                  </button>
                </div>
              )}
              {lens === "Vortices" && (
                <div className={`${styles.pill} ${styles.context}`}>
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
                </div>
              )}
              <div className={styles.meta}>
                <Segmented label="View" options={lenses} icons={lensIcons} value={lens} onSelect={setLens} />
                <div className={styles.eye}>
                  <Menu label="Camera" up glyph={glyph.camera} value={region} options={regions.map(value => ({ value }))} onSelect={focus} />
                  {lens !== "Airflow" && (
                    <button
                      type="button"
                      className={styles.toggle}
                      title="Show the air's path"
                      aria-pressed={streaked[lens]}
                      onClick={() => setStreaked({ ...streaked, [lens]: !streaked[lens] })}
                    >
                      {icon(glyph.airflow)} Streaks
                    </button>
                  )}
                </div>
                <Legend scale={scaleOf(lens, field, c.speed, spin, 60 * turns)} reading={reading} />
              </div>
            </div>
            <div className={styles.setup} data-open={panel === "settings" || undefined}>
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
              <Slider
                label="Detail"
                min={-1}
                max={3}
                step={1}
                unit={spacing ? mm(spacing) : ""}
                shown={auto ? "Auto" : gridNames[draft.grid]!}
                value={auto ? -1 : draft.grid}
                onChange={setDetail}
                onCommit={adjust}
              />
            </div>
          </div>
          {details && <EngineeringData title={title} model={c.model} report={report} figures={figures} vehicle={vehicle} caution={figures ? caution : ""} onClose={() => setPanel(null)} />}
        </>
      )}
    </div>
  );
}
