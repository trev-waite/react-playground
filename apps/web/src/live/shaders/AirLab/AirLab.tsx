import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useGpu } from "@/gpu";
import { watchShowcase } from "@/live/kit/showcase";
import styles from "./AirLab.module.css";
import { readFile } from "./build";
import { type Case, detailRange, type Model, models, opening, published } from "./cases";
import { icon, Segmented, Slider } from "./Controls";
import { EngineeringData } from "./EngineeringData";
import { fmt, mm } from "./format";
import { finest, gridNames, plan, type Plan } from "./grid";
import { Legend, scaleOf } from "./Legend";
import { readLoads, settling } from "./loads";
import { Menu } from "./Menu";
import { type Before, Metrics } from "./Metrics";
import { aim, orbit, views } from "./orbit";
import { keep, recall } from "./pace";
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
const draftNote = "Draft is for seeing the air move. Raise Detail before reading the loads.";
const matches = (query: string) => typeof matchMedia === "function" && matchMedia(query).matches;
const idle: Report = { key: "", phase: "meshing", cells: 0, samples: [], steps: 0, rate: 0, left: null, memory: 0, taps: [], swirl: 0, thin: [], sketchy: false };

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
  places.forEach(({ x, y }, i) => {
    const label = host.children[i] as HTMLElement | undefined;
    if (!label) return;
    let top = y * h - 40;
    for (const t of tops) if (Math.abs(t.x - x * w) < 136 && Math.abs(t.y - top) < 40) top = t.y - 40;
    tops.push({ x: x * w, y: top });
    label.style.translate = `${x * w}px ${y * h}px`;
    label.style.setProperty("--lift", y * h - top + "px");
    label.toggleAttribute("data-flip", x > 0.72);
    label.toggleAttribute("data-on", inFrame({ x, y }) && host.offsetTop + top > 128);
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
  // Until the user sets the detail, it follows what this device proves able to run.
  const [auto, setAuto] = useState(true);
  const [found, setFound] = useState(recall);
  const [fitted, setFitted] = useState<"up" | "down" | null>(null);
  const [sharpness] = useState((): [number, number] => [1, 2]);
  const [c, setCase] = useState<Case>(() => ({ model: "Race car", ...opening("Race car", found["Race car"], coarse), ride: 40, up: 1, turns: 0, length: 1 }));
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
  const report = latest.key === key || latest.final ? latest : idle;
  const { laid } = report;
  const imported = c.model === "Your model";
  const title = imported ? (c.name ?? c.model) : c.model;
  const vehicle = c.model === "Race car" || (imported && rolls);
  const figures = readLoads(report);
  const developing = figures?.developing ?? true;
  // How far through its start-up the air is, and whether the loads are past the worst of it.
  const travelled = laid && report.phase === "running" ? report.steps / laid.plan.through : 0;
  const progress = laid ? Math.min(1, travelled / settling(laid.mesh)) : 0;
  const steady = !developing && progress === 1;
  const top = auto ? detailRange(c.model, coarse).top : null;
  const ready = travelled > (vehicle ? 1.5 : 5);
  // A part the model no longer has, as after it is turned, picks out nothing.
  const wanted = pointed < 0 ? part : pointed;
  const lit = laid && !laid.mesh.names[wanted] ? -1 : wanted;
  const strength = chosen ?? Math.min(200, Math.max(2, report.swirl || 16));
  const look = { lens, streaks: streaked[lens], running: !paused, field, plane, strength, region, part: lit };
  const [first] = useState((): Live => ({
    case: c,
    key,
    view: { ...views.Whole },
    look: { ...look, position: cuts.Cross },
    pointer: null,
    showing: false,
    sweeping: false,
    top,
    steady: false,
  }));
  const live = useRef(first);
  useLayoutEffect(() => {
    Object.assign(live.current, { case: c, key, sweeping: sweeping && cutting, top, steady });
    Object.assign(live.current.look, look);
    placeCut(cut.current, laid?.plan, live.current.look);
  });
  useLayoutEffect(() => watchShowcase(root.current!, showing => (live.current.showing = showing)), []);
  const { status, error: gpuError } = useGpu(canvas, {
    label: "Air Lab",
    features: ["shader-f16", "timestamp-query"],
    maxLimits: ["maxStorageBufferBindingSize", "maxBufferSize", "maxStorageBuffersPerShaderStage"],
    dpr: sharpness,
    start: session =>
      startAirLab(session, live, sharpness, {
        onReport(next) {
          setReport(next);
          if (next.laid) setRolls(!!next.laid.mesh.axles);
        },
        onProbe: setReading,
        onFit,
        onProven: () => keep(live.current.case.model, live.current.case.grid),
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
  /** Moves to the detail the device turned out to suit, and opens this model that way from now on. */
  function onFit(grid: number) {
    const { model, grid: was } = live.current.case;
    setFitted(grid > was ? "up" : "down");
    setFound(all => ({ ...all, [model]: grid }));
    commit(now => ({ ...now, grid }));
  }
  function setDetail(grid: number) {
    setAuto(grid < 0);
    setDraft({ ...draft, grid: grid < 0 ? opening(c.model, found[c.model], coarse).grid : grid });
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
    setFitted(null);
    if (figures && ready && JSON.stringify([draft.speed, draft.ride, draft.length, draft.grid]) !== JSON.stringify([c.speed, c.ride, c.length, c.grid])) setBefore({ case: c, figures });
    setCase(draft);
  }
  function forget() {
    setFitted(null);
    setStrength(null);
    setBefore(null);
    pick(-1);
    pointAt(-1);
  }
  function turn(to: Partial<Case>) {
    setFitted(null);
    setBefore(null);
    pick(-1);
    commit(now => ({ ...now, ...to }));
  }
  /** Where a model opens. Detail set by hand carries over to it. */
  function opened(model: Model, known: number | undefined, now: Case) {
    const { speed, grid } = opening(model, known, coarse);
    // Asked of `live`, since a file can take long enough to read for the detail to be set meanwhile.
    return { speed, grid: live.current.top === null ? now.grid : grid };
  }
  function choose(model: Model) {
    asked.current++;
    setError("");
    forget();
    commit(now => ({ ...now, model, ...opened(model, found[model], now) }));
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
    // What suited the last file says nothing about this one.
    setFound(all => ({ ...all, "Your model": undefined }));
    setRolls(false);
    // Two files may share a name, so a load always counts as a new run.
    restart(n => n + 1);
    commit(now => ({ ...now, model: "Your model", name: f.name, ...read.opened, ...opened("Your model", undefined, now) }));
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
  const building = fitted ? `${fitted === "up" ? "This GPU can do more. Building" : "Keeping up with this GPU. Building"} ${gridNames[c.grid]} detail` : laid ? "Building the grid" : "Loading the model";
  const [stage, words] =
    report.phase === "error"
      ? (["still", report.message ?? ""] as const)
      : report.phase === "meshing"
        ? (["building", building] as const)
        : paused
          ? (["still", "Paused"] as const)
          : steady
            ? (["steady", "Steady"] as const)
            : (["settling", progress < 1 ? "Air is settling" : "Settled enough to read, still moving"] as const);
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
              before={before}
              now={c}
              rough={!steady || report.sketchy || c.grid === 0}
              ready={ready}
              busy={!figures && !paused && report.phase !== "error"}
              settling={stage === "building" || stage === "settling"}
              thin={report.thin}
              note={thinNote}
              chosen={part}
              onPoint={pointAt}
              onChoose={id => pick(part === id ? -1 : id)}
            />
            <div className={styles.subject}>
              <div className={styles.named}>
                <Menu
                  label="Model"
                  value={c.model}
                  options={models.filter(m => m !== "Your model" || c.raw).map(m => (m === "Your model" ? { value: m, text: c.name } : { value: m, hint: hints[m] }))}
                  extra={{ text: "Open an STL…", hint: "Or drop one anywhere", onSelect: () => file.current?.click() }}
                  onSelect={choose}
                />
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
              <Progress stage={stage} words={words} share={progress} left={report.left} />
              {error && (
                <div className={styles.error} role="alert">
                  {error}
                </div>
              )}
            </div>
            <div className={`${styles.pill} ${styles.tools}`}>
              <button type="button" className={styles.tool} aria-label={paused ? "Run solver" : "Hold solver"} title={paused ? "Run" : "Hold"} onClick={() => pause(!paused)}>
                {icon(paused ? glyph.play : glyph.hold)}
              </button>
              <button type="button" className={styles.tool} aria-label="Restart from still air" title="Restart"
                onClick={() => {
                  setFitted(null);
                  restart(runs + 1);
                }}
              >
                {icon(glyph.restart)}
              </button>
              <button type="button" className={styles.tool} aria-label="Engineering data" aria-expanded={details} title="Engineering data" onClick={() => explain(!details)}>
                {icon(glyph.data)}
              </button>
            </div>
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
                      Streaks
                    </button>
                  )}
                </div>
                <Segmented label="View" options={lenses} icons={lensIcons} value={lens} onSelect={setLens} />
                <Legend scale={scaleOf(lens, field, c.speed, spin, 60 * turns)} reading={reading} />
              </div>
            </div>
            <div className={styles.setup}>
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
                shown={(auto ? "Auto, " : "") + gridNames[draft.grid]}
                value={auto ? -1 : draft.grid}
                onChange={setDetail}
                onCommit={adjust}
              />
              {figures && caution && <p className={styles.caution}>{caution}</p>}
            </div>
          </div>
          {details && <EngineeringData title={title} model={c.model} report={report} figures={figures} vehicle={vehicle} caution={figures ? caution : ""} onClose={() => explain(false)} />}
        </>
      )}
    </div>
  );
}
