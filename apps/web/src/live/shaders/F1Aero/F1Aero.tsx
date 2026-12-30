import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { baseline, topSpeed } from "./car";
import { icon, Segmented, signed, Slider } from "./Controls";
import { driverKeys } from "./driverKeys";
import { AutoLap, DriverInputs, DriverReadings } from "./DriverPanel";
import { driveRatio, finalDrive } from "./drivetrain";
import styles from "./F1Aero.module.css";
import { coefficients, heavedBy, parkedAt, settled, totals } from "./loads";
import { clamp } from "./maths";
import { parts, type Selection } from "./parts";
import { PhysicsNotes } from "./PhysicsNotes";
import { raceCar } from "./raceCar";
import { RaceControls } from "./RaceControls";
import { type Tone, toneOrder, toneStyles } from "./tones";
import { useTray } from "./tray";
import { tunnel, type Interior, type Tunnel } from "./tunnel";
import { rearTyre, rollingRatio } from "./tyres";
import { axleName, centred, type Drive, driveDefaults, driveViews, home, inspectionView, type Mode, modes, type Perch, perches, type Settings, type Study, views } from "./views";
import { wakeRise } from "./wake";

const driveControls = [
  ["spread", "Bodywork", 0, 100, 1, "%"],
  ["rpm", "Engine", 3000, 15000, 100, "rpm"],
  ["gear", "Gear", 1, 8, 1, ""],
  ["play", "Playback", 0.25, 2, 0.25, "%"],
] as const;
const controls = [
  ["ride", "Static ride", 18, 95, 1, "mm"],
  ["frontOpening", "Front flap", 0, 100, 1, "%"],
  ["opening", "Rear flap", 0, 100, 1, "%"],
  ["speed", "Air speed", 60, topSpeed, 5, "km/h"],
] as const;
const viewNames = Object.keys(views) as (keyof typeof views)[];
const studies = (Object.keys(driveViews) as Study[]).filter(name => name !== "Cockpit");
const perchNames = Object.keys(perches) as Perch[];
const perchView = (perch: Perch) => {
  const { yaw, pitch, zoom } = perches[perch];
  return { yaw, pitch, zoom };
};
const stillness = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A 2026 F1 car in moving air, its power unit and its cockpit, each open to look around and adjust. */
export function F1Aero() {
  const [selected, setPart] = useState<Selection>();
  const [setup, setSetup] = useState(baseline);
  const [drive, setDrive] = useState<Drive | null>(null);
  const [focus, focusOn] = useState<keyof typeof views>("Full");
  const [pressure, paintPressure] = useState(false);
  const [vortices, showVortices] = useState(false);
  const [show, showAir] = useState(true);
  const [paused, pause] = useState(stillness);
  const [scrubbing, setScrubbing] = useState(false);
  const [accent, setAccent] = useState<Settings["accent"]>("rear");
  const [details, explain] = useState(false);
  const [failed, fail] = useState(false);
  const [interior, setInterior] = useState<Interior>("ready");
  const [tone, chooseTone] = useState<Tone>("real");
  const [sound, setSound] = useState(true);
  const [turns, turn] = useState(0);
  const [car] = useState(() => raceCar(gear => finalDrive / driveRatio(gear), rearTyre.radius));
  const real = tone === "real";
  const toneName = tone[0]!.toUpperCase() + tone.slice(1);
  const cockpit = drive?.study === "Cockpit";
  const mode: Mode = cockpit ? "Cockpit" : drive ? "Power unit" : "Aero";
  const axleView = axleName(drive?.study);
  const touched = () => car.state.touched;
  const driven = useSyncExternalStore(car.subscribe, touched, touched);
  // Reset shows once there is something to put back. A moved camera shows it too, in the style sheet.
  const changed = cockpit
    ? driven
    : drive
      ? setup.ride !== baseline.ride || driveControls.some(([key]) => drive[key] !== driveDefaults[key])
      : controls.some(([key]) => setup[key] !== baseline[key]);

  const canvas = useRef<HTMLCanvasElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const tags = useRef<HTMLDivElement>(null);
  const spots = useRef<HTMLDivElement>(null);
  const info = useRef<HTMLButtonElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  const sim = useRef<Tunnel>(null);
  const savedCamera = useRef({ view: centred(home), away: false, pressure: false });

  // On track the springs carry the downforce. In power-unit mode the car is parked.
  const platformState = drive ? parkedAt(setup) : settled(setup);
  const result = platformState.solution;
  const loaded = heavedBy(setup, platformState);
  const { down, drag } = totals(result);
  const reference = totals(settled({ ...baseline, speed: setup.speed }).solution);
  // The load on the part this view looks at.
  const part = {
    Front: ["Front wing", result.frontLoad] as const,
    Floor: ["Floor", result.floorLoad] as const,
    Rear: ["Rear wing", result.wingLoad] as const,
  }[focus as "Front" | "Floor" | "Rear"];
  const rise = !drive && (details || focus === "Wake") ? wakeRise(loaded, result) : null;
  const wakeView = focus === "Wake" && !pressure;
  const stopped = paused || (!drive && !show && !vortices);

  const settings = {
    ...loaded,
    pitch: platformState.rake,
    drive,
    car,
    focus,
    pressure,
    show,
    vortices,
    paused,
    scrubbing,
    accent,
    tone,
  };
  const state = useRef<Settings>({ ...settings, room: 1, view: centred(home) });
  const { root, tray, handle, open, toggle, grip } = useTray(makeRoom);
  useLayoutEffect(() => {
    probe.current!.hidden = true;
    Object.assign(state.current, settings);
    sim.current?.wake();
  });
  useEffect(() => {
    const instance = tunnel(
      { canvas: canvas.current!, probe: probe.current!, status: status.current!, tags: tags.current!, spots: spots.current! },
      state.current,
      { onPart: setPart, onReduce: () => pause(true), onPlay: () => play.current?.click(), onFail: () => fail(true), onInterior: setInterior },
    );
    sim.current = instance;
    return () => {
      instance.dispose();
      sim.current = null;
    };
  }, []);
  // The driver feels the forces this setup makes with the wings shut and open.
  useEffect(() => {
    if (cockpit) car.aero({ corner: coefficients(setup, 0), straight: coefficients(setup, 100) });
  }, [cockpit, setup, car]);
  useEffect(() => {
    if (cockpit && !details) return driverKeys(root.current!, car);
  }, [cockpit, details, car, root]);
  // A press must show at once, also while the lap is paused.
  useEffect(() => car.subscribe(() => sim.current?.wake()), [car]);

  function makeRoom(room: number) {
    state.current.room = room;
    sim.current?.wake();
  }
  function aim(view: Partial<Settings["view"]>, away = false) {
    setPart(undefined);
    Object.assign(state.current.view, { panX: 0, panY: 0, panZ: 0 }, view);
    root.current!.toggleAttribute("data-away", away);
    probe.current!.hidden = true;
    sim.current?.wake();
  }
  function study(part: Study) {
    if (!drive) savedCamera.current = { view: { ...state.current.view }, away: root.current!.hasAttribute("data-away"), pressure };
    void sim.current?.openUp();
    setDrive({ ...driveDefaults, cutaway: true, ...drive, brakes: false, study: part });
    aim(part === "Cockpit" ? { ...driveViews.Cockpit, ...perchView(drive?.perch ?? driveDefaults.perch) } : driveViews[part]);
    paintPressure(false);
    explain(false);
  }
  function sit(perch: Perch) {
    if (!drive) return;
    setDrive({ ...drive, perch });
    aim(perchView(perch));
  }
  function switchMode(next: Mode) {
    if (next === "Cockpit") canvas.current?.focus({ preventScroll: true });
    sim.current?.sound(next === "Cockpit" && sound);
    if (next !== "Aero") return study(next === "Cockpit" ? "Cockpit" : "Assembly");
    if (!drive) return;
    setDrive(null);
    explain(false);
    paintPressure(savedCamera.current.pressure);
    aim(savedCamera.current.view, savedCamera.current.away);
  }
  function look(label: keyof typeof views) {
    focusOn(label);
    // These two are views of the air itself.
    if (label === "Volume" || label === "Wake") showAir(true);
    if (focus === label || views[focus] !== views[label]) aim(views[label]);
  }
  /** Puts the sliders and the camera back, and leaves the view and what it shows alone. */
  function reset() {
    if (drive) {
      if (cockpit) car.reset();
      else {
        const { spread, rpm, gear, play } = driveDefaults;
        setSetup({ ...setup, ride: baseline.ride });
        setDrive({ ...drive, spread, rpm, gear, play });
      }
      aim(cockpit ? perchView(drive.perch) : inspectionView(drive.study, drive.brakes));
    } else {
      setSetup(baseline);
      setAccent("rear");
      aim(views[focus]);
    }
    // Its button leaves with nothing left to put back.
    play.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!selected) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setPart(undefined);
      }
    }
    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, [selected]);
  const covered = cockpit ? "cockpit" : "engine";
  const notice = failed
    ? "WebGL 2 is needed for the model. Force estimates remain available."
    : !drive || interior === "ready"
      ? null
      : interior === "loading"
        ? `Loading the ${covered}…`
        : `The ${covered} could not load. Refresh the page to try again.`;
  const hint = drive
    ? drive.brakes
      ? drive.study === "Front axle"
        ? "335 mm front disc · carbon-carbon"
        : "270 mm rear disc · carbon-carbon"
      : axleView
        ? drive.study === "Rear axle"
          ? "Half-shafts · CV joints · pushrods"
          : "Steering rack · pushrods · heave spring"
        : drive.study === "Battery"
          ? "Energy store · inverter · MGU-K"
          : drive.study === "V6"
            ? "90° V6 · twin overhead cams per bank"
            : drive.study === "Gearbox"
              ? "8 speeds · 4.5:1 final drive"
              : null
    : pressure
      ? "Point at the car to read its pressure"
      : vortices
        ? "Pick a dot to name its vortex"
        : focus === "Sidepod"
          ? "Shoulder and undercut flow"
          : null;
  return (
    <div
      ref={root}
      className={styles.root}
      role="region"
      aria-label="F1 aerodynamics simulator"
      data-pressure={pressure}
      data-tone={tone}
      data-open={open || undefined}
      data-layers={!drive || undefined}
      style={toneStyles[tone]}
    >
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label={cockpit ? "Silverstone. W accelerates, S brakes, A and D steer. Q shifts down and E shifts up. Space plays or pauses." : "2026 F1 aerodynamic model. Tap a part to learn about it. Drag or use arrows to orbit. Pinch a part to zoom in on it, or use plus and minus. Hold Shift to slide. Double-click or Home restores the camera. Space plays or pauses."}
      />
      {selected && (
        <i
          key={selected.at}
          aria-hidden="true"
          className={styles.pick}
          style={{ left: `${100 * selected.x}%`, top: `${100 * selected.y}%` }}
        />
      )}
      {selected && (
        <div key={selected.part} data-side={selected.x <= 0.5 ? "right" : "left"} className={styles.part} aria-label="Part information" role="group" data-overlay>
          <div role="status">
            <b>{parts[selected.part][0]}</b>
            {parts[selected.part][1]}
          </div>
          <button type="button" aria-label="Close part information" onClick={() => {
            setPart(undefined);
            canvas.current?.focus({ preventScroll: true });
          }}>
            {icon("M7 7l10 10M17 7 7 17")}
          </button>
        </div>
      )}
      <RaceControls car={car} spots={spots} active={cockpit} />
      <div ref={tags} className={styles.tags} role="group" aria-label="Vortex names" hidden={!vortices || !!drive} />
      <div ref={probe} className={styles.probe} hidden>
        <b />
        <span />
      </div>
      {notice && (
        <div role="status" className={styles.notice}>
          {notice}
        </div>
      )}
      <header>
        <div>
          <div className={styles.instruments} data-overlay>
            {cockpit ? (
              <DriverReadings car={car} />
            ) : drive ? (
              <>
                <div>
                  <div className={styles.label}>Crankshaft</div>
                  <strong>
                    {drive.rpm.toLocaleString("en-US")} <small>rpm</small>
                  </strong>
                </div>
                <div>
                  <div className={styles.label}>{drive.study === "Front axle" ? "Front axle" : "Rear axle"}</div>
                  <strong>
                    {Math.round(
                      ((drive.rpm * driveRatio(drive.gear)) / finalDrive) *
                        (drive.study === "Front axle" ? rollingRatio : 1),
                    ).toLocaleString("en-US")}{" "}
                    <small>rpm</small>
                  </strong>
                </div>
              </>
            ) : (
              (
                [
                  ["Downforce", down, 22000, reference.down],
                  ["Drag", drag, 6400, reference.drag],
                ] as const
              ).map(([name, value, max, from]) => (
                <div key={name} role="group" aria-label={name + " estimate"}>
                  <div className={styles.label}>
                    {name}
                    {Math.abs(value - from) >= 5 && (
                      <span className={styles.figure} title="Change from the default setup at this speed, in kN">
                        {signed((value - from) / 1000, 2, "+")}
                      </span>
                    )}
                  </div>
                  <strong>
                    {(value / 1000).toFixed(2)} <small>kN</small>
                  </strong>
                  <div className={styles.meter}>
                    <span style={{ width: clamp(value / max) * 100 + "%" }} />
                  </div>
                </div>
              ))
            )}
          </div>
          <div className={styles.estimate} data-hint={cockpit || undefined} data-overlay>
            <span ref={status} className={styles.status} hidden={!!drive || !(pressure || vortices || ((focus === "Volume" || focus === "Sidepod") && show))} />
            {cockpit
              ? <>Silverstone<span className={styles.shortcuts}> · WASD to drive · Q/E to shift</span></>
              : drive
                ? {
                    Assembly: "Hybrid power unit",
                    Battery: "Battery & MGU-K",
                    Gearbox: "Transmission",
                    V6: "1.6 L V6",
                    "Front axle": "Front suspension",
                    "Rear axle": "Rear suspension",
                    Cockpit: "",
                  }[drive.study] +
                    " · " +
                    (drive.cutaway ? "Cutaway" : "Enclosed")
                : "L/D " + (down / drag).toFixed(2)}
            {!drive && (
              <>
                {" · Balance "}
                <span className={styles.figure}>{(result.axles.balance * 100).toFixed(1)}%</span>
                {" front"}
                {part && (
                  <>
                    {` · ${part[0]} `}
                    <span className={styles.figure}>{(part[1] / 1000).toFixed(2)} kN</span>
                  </>
                )}
                {focus === "Front" ? " · Wing\u00a0ride\u00a0" : " · Loaded\u00a0ride\u00a0"}
                <span className={styles.figure} data-plank={platformState.plank > 0 || undefined}>
                  {Math.round(focus === "Front" ? platformState.wing : platformState.ride)}&nbsp;mm
                </span>
                {platformState.plank > 0 && " on plank"}
              </>
            )}
            {focus === "Wake" && rise !== null && (
              <> · Wake rise ≈ {(rise * 100).toFixed(1)} cm</>
            )}
          </div>
        </div>
        <div className={`${styles.pill} ${styles.tools}`} data-overlay {...grip}>
          <button type="button" className={`${styles.tool} ${styles.reset}`} data-changed={changed || undefined} title="Put the sliders and camera back" onClick={reset}>
            Reset
          </button>
          {cockpit ? (
            <button
              type="button"
              className={styles.tool}
              aria-label="Engine sound"
              title={sound ? "Mute engine" : "Unmute engine"}
              aria-pressed={sound}
              onClick={() => {
                sim.current?.sound(!sound);
                setSound(!sound);
              }}
            >
              {icon("M3 9h4l5-4v14l-5-4H3z" + (sound ? "M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12" : "M16 10l5 5m0-5-5 5"))}
            </button>
          ) : drive ? (
            <button
              type="button"
              className={styles.tool}
              aria-label="Cutaway"
              title="Cutaway"
              aria-pressed={drive.cutaway}
              onClick={() => {
                if (drive.brakes) aim(driveViews[drive.study]);
                setDrive({ ...drive, brakes: false, cutaway: !drive.cutaway });
              }}
            >
              {icon("M4 5h16v14H4zM12 5v14M4 12l7-7M5 19l7-7")}
            </button>
          ) : (
            <button
              type="button"
              className={styles.tool}
              aria-label="Airflow"
              title="Airflow"
              aria-pressed={show}
              onClick={() => showAir(!show)}
            >
              {icon("M3 8h9a3 3 0 1 0-3-3M3 12h15a3 3 0 1 0-3-3M6 16h8a3 3 0 1 1-3 3")}
            </button>
          )}
          <button
            ref={play}
            type="button"
            className={styles.tool}
            aria-label={cockpit ? (paused ? "Play lap" : "Pause lap") : drive ? (paused ? "Play engine" : "Pause engine") : stopped ? "Play airflow" : "Pause airflow"}
            title={stopped ? "Play" : "Pause"}
            onClick={() => {
              if (!drive && !show && !vortices) {
                showAir(true);
                pause(false);
              } else pause(!paused);
            }}
          >
            {icon(stopped ? "M8 5.5v13l10.5-6.5z" : "M9 6v12M15 6v12")}
          </button>
          <button
            type="button"
            className={`${styles.tool} ${styles.tone}`}
            aria-label={"Finish: " + toneName}
            title={"Finish: " + toneName}
            onClick={() => {
              chooseTone(toneOrder[(toneOrder.indexOf(tone) + 1) % toneOrder.length]!);
              turn(turns + 1);
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="8.5" />
              <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" style={{ transform: `rotate(${turns * 180}deg)` }} />
            </svg>
          </button>
          <button
            ref={info}
            type="button"
            className={styles.tool}
            aria-label="About the physics"
            aria-expanded={details}
            title="About the physics"
            onClick={() => {
              setPart(undefined);
              explain(!details);
            }}
          >
            {icon("M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 11v5m0-8.5v.5")}
          </button>
        </div>
      </header>
      <div className={styles.dock} data-overlay {...grip}>
        <Segmented
          label="Mode"
          options={modes}
          value={mode}
          onSelect={switchMode}
          onAim={() => sim.current?.openUp()}
        />
        <button
          ref={handle}
          type="button"
          className={`${styles.toggle} ${styles.handle}`}
          aria-label="Controls"
          title="Controls"
          aria-expanded={open}
          onClick={() => {
            toggle();
            explain(false);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 8h16M4 16h16" />
            <circle cx="8.5" cy="8" r="2.5" />
            <circle cx="15.5" cy="16" r="2.5" />
          </svg>
        </button>
      </div>
      <footer ref={tray} {...grip}>
        <div className={styles.meta} data-overlay>
          {cockpit ? (
            <>
              <Segmented label="Viewpoint" options={perchNames} value={drive.perch} onSelect={sit} />
              <AutoLap car={car} />
            </>
          ) : drive ? (
            <>
              <Segmented label="Subsystem" options={studies} value={drive.study} onSelect={study} />
              {axleView && (
                <button
                  className={styles.toggle}
                  type="button"
                  aria-pressed={drive.brakes}
                  onClick={() => {
                    const brakes = !drive.brakes;
                    aim(inspectionView(drive.study, brakes));
                    setDrive({ ...drive, brakes, cutaway: brakes || drive.cutaway });
                  }}
                >
                  {icon(
                    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM12 3v3M12 18v3",
                  )}
                  Brake detail
                </button>
              )}
            </>
          ) : (
            <>
              <Segmented
                label="Camera"
                options={viewNames}
                value={focus}
                onSelect={look}
              />
              <button
                type="button"
                className={`${styles.toggle} ${styles.compact}`}
                aria-label="Vortices"
                aria-pressed={vortices}
                onPointerEnter={() => sim.current?.prepare()}
                onFocus={() => sim.current?.prepare()}
                title="Trace the vortices the wings, floor and tyres shed"
                onClick={() => {
                  paintPressure(false);
                  showVortices(!vortices);
                }}
              >
                {icon(
                  "M21 12a9 9 0 1 0-9 9c4 0 7-2.5 7-6.5S16 8 12.5 8 7 10 7 13s2 4.5 4.5 4.5 4-1.5 4-3.5-1.5-3-3-3-2.5 1-2.5 2.2",
                )}
                <span>Vortices</span>
              </button>
              <button
                type="button"
                className={styles.toggle}
                aria-pressed={pressure}
                onPointerEnter={() => sim.current?.prepare()}
                onFocus={() => sim.current?.prepare()}
                onClick={() => {
                  setPart(undefined);
                  paintPressure(!pressure);
                  showVortices(false);
                }}
              >
                {icon("M3 9c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0")}
                Pressure
              </button>
            </>
          )}
          <span className={hint ? styles.hint : `${styles.hint} ${styles.orbit}`}>
            {hint ?? (
              <>
                <span>{cockpit ? "Drag to look around · pinch to zoom" : "Tap a part · drag to orbit"}</span>
                <span>{cockpit ? ", or Ctrl + scroll" : " · pinch to zoom"}</span>
              </>
            )}
          </span>
          {drive ? null : vortices ? (
            <div className={`${styles.scale} ${styles.rotation}`} data-overlay title="Streamwise rotation seen from behind the car">
              <span>Clockwise</span> seen from behind · m²/s <span>Counterclockwise</span>
            </div>
          ) : pressure ? (
            <div className={styles.scale} data-overlay title="Surface pressure coefficient, relative to ambient pressure">
              Cₚ −3
              <span className={`${styles.spectrum} ${styles.skin}`} />
              +1
            </div>
          ) : !show ? null : wakeView ? (
            <div
              className={styles.scale} data-overlay
              title="Axial speed divided by free-stream speed. Negative values indicate reverse flow."
            >
              Axial speed −0.2× <span className={`${styles.spectrum} ${styles.velocity}`} /> 1.5×
            </div>
          ) : (
            <div className={styles.scale} data-overlay title="Pressure coefficient, relative to ambient pressure">
              Cₚ −1.4
              <span className={styles.spectrum} />
              +0.8
            </div>
          )}
        </div>
        <div className={styles.inputs}>
          {cockpit ? (
            <DriverInputs car={car} />
          ) : drive
            ? driveControls.map(control => {
                const [key, label, min, max, step, unit] = axleView && control[0] === "spread" ? controls[0] : control;
                const locked = key === "spread" && drive.study !== "Assembly";
                return (
                  <Slider
                    key={key}
                    label={label}
                    min={min}
                    max={max}
                    step={step}
                    unit={unit}
                    value={key === "ride" ? setup.ride : drive[key]}
                    disabled={locked}
                    title={locked ? "Bodywork moves in Assembly" : undefined}
                    onChange={next => {
                      if (key === "ride") setSetup({ ...setup, ride: next });
                      else setDrive({ ...drive, [key]: next });
                    }}
                  />
                );
              })
            : controls.map(([key, name, min, max, step, unit]) => (
                <Slider
                  key={key}
                  label={name}
                  min={min}
                  max={max}
                  step={step}
                  unit={unit}
                  value={setup[key] ?? 0}
                  accent={!real && ((key === "opening" && accent === "rear") || (key === "frontOpening" && accent === "front"))}
                  onScrub={setScrubbing}
                  onChange={next => {
                    if (key === "opening") setAccent("rear");
                    if (key === "frontOpening") setAccent("front");
                    setSetup({ ...setup, [key]: next });
                  }}
                />
              ))}
        </div>
      </footer>
      {details && (
        <PhysicsNotes
          mode={mode}
          real={real}
          setup={setup}
          platform={platformState}
          rise={rise}
          anchor={info}
          onClose={() => explain(false)}
        />
      )}
    </div>
  );
}
