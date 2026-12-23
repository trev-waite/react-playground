import styles from "./AirLab.module.css";
import { fmt } from "./format";
import type { Field, Lens, Reading } from "./renderer";

type Scale = {
  /** What the two ends mean, in a few words each. */
  ends: [string, string];
  note: string;
  colours: keyof typeof ramps;
  ticks: { at: number; text: string }[];
  /** Where a reading falls, from 0 to 1. */
  find?: (reading: Reading) => number;
};

// The shaders' own colours.
const ramps = {
  pressure: "linear-gradient(90deg, #99ebff, #2978ff 42.86%, #80878f 71.43%, #ff5c29)",
  speed: "linear-gradient(90deg, #ff5c29 15.4%, #ccd6e0 66.67%, #2978ff)",
  losses: "linear-gradient(90deg, #452e8c, #ed5473, #ffedad)",
  spin: "linear-gradient(90deg, #bfe0ff, #2e99ff 20%, #174d80 50%, #803a17 50%, #ff732e 80%, #ffd9c7)",
  turn: "linear-gradient(90deg, #2e99ff, #111418 50%, #ff732e)",
} as const;

const turning = ["↻ Clockwise", "Anticlockwise ↺"] as [string, string];
const behind = "Seen from behind";

/** The one scale a view is read against. `speed` is the wind's in km/h, `weakest` the slowest vortex drawn and `whirl` one turn of the section's spin, in turns a second. */
export function scaleOf(lens: Lens, field: Field, speed: number, weakest: number, whirl: number): Scale {
  if (lens === "Vortices")
    return {
      ends: turning,
      note: behind,
      colours: "spin",
      ticks: [
        { at: 0, text: fmt(10 * weakest, 0) },
        { at: 0.5, text: fmt(weakest, weakest < 10 ? 1 : 0) + " rev/s" },
        { at: 1, text: fmt(10 * weakest, 0) },
      ],
    };
  if (lens === "Section" && field === "Spin")
    return {
      ends: turning,
      note: behind,
      colours: "turn",
      ticks: [
        { at: 0, text: fmt(whirl, 0) },
        { at: 0.5, text: "0 rev/s" },
        { at: 1, text: fmt(whirl, 0) },
      ],
    };
  if (lens === "Section" && field === "Losses")
    return {
      ends: ["Clean air", "Dead air"],
      note: "Energy the air has lost",
      colours: "losses",
      ticks: [
        { at: 0, text: "0" },
        { at: 0.5, text: "50%" },
        { at: 1, text: "100%" },
      ],
      find: r => 1 - r.head,
    };
  if (lens === "Airflow" || (lens === "Section" && field === "Speed"))
    return {
      ends: ["Slower", "Faster"],
      note: "Than the wind arriving",
      colours: "speed",
      ticks: [
        { at: 0, text: "0" },
        { at: 2 / 3, text: fmt(speed, 0) + " km/h" },
        { at: 1, text: fmt(1.5 * speed, 0) },
      ],
      find: r => r.speed / 1.5,
    };
  return {
    ends: ["Pulls", "Pushes"],
    note: "Pressure on the surface, Cₚ",
    colours: "pressure",
    ticks: [
      { at: 0, text: "−2.5" },
      { at: 1.5 / 3.5, text: "−1" },
      { at: 2.5 / 3.5, text: "0" },
      { at: 1, text: "+1" },
    ],
    find: r => (r.cp + 2.5) / 3.5,
  };
}

/** The scale of the view in words, colours and numbers, with a marker at whatever is pointed at. */
export function Legend({ scale, reading }: { scale: Scale; reading: Reading | null }) {
  const at = reading && scale.find ? Math.min(1, Math.max(0, scale.find(reading))) : null;
  return (
    <div className={styles.legend}>
      <div className={styles.ends}>
        <b>{scale.ends[0]}</b>
        <span>{scale.note}</span>
        <b>{scale.ends[1]}</b>
      </div>
      <div className={styles.ramp} style={{ background: ramps[scale.colours] }}>
        <span data-on={at !== null || undefined} style={at === null ? undefined : { left: 100 * at + "%" }} />
      </div>
      <div className={styles.ticks}>
        {scale.ticks.map(({ at, text }) => (
          <span key={at} style={{ left: 100 * at + "%", translate: -100 * at + "%" }}>
            {text}
          </span>
        ))}
      </div>
    </div>
  );
}
