import { frontAxle, type Setup } from "./car";
import { pi, type V } from "./maths";
import type { RaceCar } from "./raceCar";
import type { Tone } from "./tones";
import type { UnitRange } from "./unitTools";

export const driveViews = {
  Assembly: { target: -1.84, yaw: -0.42, pitch: 0.36, zoom: 0.62 },
  V6: { target: -0.9, yaw: -0.29, pitch: 0.24, zoom: 2.8 },
  Battery: { target: -1.537, yaw: -0.29, pitch: 0.88, zoom: 2.55 },
  Gearbox: { target: -0.29, yaw: 0.31, pitch: 0.41, zoom: 2.75 },
  "Front axle": { target: -3.21, yaw: -1.16, pitch: 0.38, zoom: 1.68 },
  "Rear axle": { target: -0.12, yaw: 1.16, pitch: 0.38, zoom: 1.68 },
  Cockpit: { target: -2.17, yaw: pi / 2, pitch: 0.3, zoom: 1 },
};

export type Study = keyof typeof driveViews;

// Where the driver's eyes sit, and two places to look at the wheel from.
export const perches = {
  Driver: { eye: [-1.7, 0.738, 0], yaw: pi / 2, pitch: 0.145, zoom: 0.89 },
  Wheel: { eye: [-1.763, 0.646, 0], yaw: pi / 2, pitch: 0.3, zoom: 1.32 },
  // The wheel comes off its column and turns round for this one.
  Paddles: { eye: [-1.7, 0.7, 0], yaw: pi / 2, pitch: 0.36, zoom: 1.3 },
} as const satisfies Record<string, { eye: V } & Omit<Pose, "target">>;

export type Perch = keyof typeof perches;

export function inspectionView(study: Study, brakes = false) {
  if (!brakes) return driveViews[study];
  // Each view faces the open side of the shroud, where the caliper sits.
  return study === "Front axle"
    ? { target: frontAxle, yaw: -1.22, pitch: 0.2, zoom: 3.5 }
    : { target: -0.035, yaw: -1.84, pitch: 0.145, zoom: 4.17 };
}

export const driveDefaults = { spread: 100, rpm: 9600, gear: 5, play: 1, brakes: false, perch: "Driver" as Perch };

export type Drive = typeof driveDefaults & { study: Study; cutaway: boolean };

/** What the cockpit's opening shows of the car's inside with the bodywork on. */
export const showsShut = ({ part, caseSide }: UnitRange) => part === "seat" || (part === "cell" && !caseSide);

export const axleName = (view?: Study) => view === "Front axle" || view === "Rear axle";

export const modes = ["Aero", "Power unit", "Cockpit"] as const;
export type Mode = (typeof modes)[number];

/** A named place to look from. */
type Pose = { target: number; yaw: number; pitch: number; zoom: number };

/** The camera: a pose, and how far the point it turns about has moved to a part the visitor zoomed in on, in metres. */
export type View = Pose & { panX: number; panY: number; panZ: number };

/** A pose turned about its own middle again. */
export const centred = (pose: Pose): View => ({ target: pose.target, yaw: pose.yaw, pitch: pose.pitch, zoom: pose.zoom, panX: 0, panY: 0, panZ: 0 });

export const home: Pose = { target: -1.79, yaw: -0.57, pitch: 0.255, zoom: 0.594 };

/** The whole car as it fills a grid tile. */
export const tile: Pose = { target: -2.2, yaw: -0.8, pitch: 0.38, zoom: 0.72 };

export const views = {
  Full: home,
  Volume: home,
  Front: { target: -3.88, yaw: -1.18, pitch: 0.376, zoom: 1.31 },
  Bargeboard: { target: -2.3, yaw: 0.02, pitch: 0.2, zoom: 1.75 },
  Sidepod: { target: -1.39, yaw: -0.38, pitch: 0.145, zoom: 1.24 },
  Rear: { target: -0.36, yaw: 0.684, pitch: 0.219, zoom: 1 },
  Floor: { target: -1.79, yaw: 0.36, pitch: -0.98, zoom: 0.62 },
  Wake: { target: 1.32, yaw: 0.22, pitch: 0.78, zoom: 0.88 },
};

export type Settings = Setup & {
  // Loaded rise per metre downstream, in metres.
  pitch: number;
  drive: Drive | null;
  car: RaceCar;
  focus: keyof typeof views;
  view: View;
  /** The share of the canvas's height the controls leave for the car. */
  room: number;
  pressure: boolean;
  show: boolean;
  vortices: boolean;
  paused: boolean;
  scrubbing: boolean;
  accent: "rear" | "front";
  tone: Tone;
};
