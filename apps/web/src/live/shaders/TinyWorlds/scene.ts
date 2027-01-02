import type { BakedLight } from "./light";
import type { Walkway } from "./person";
import type { FixedCamera } from "./camera";
import { STRIDE, type Mesh, type XYZ } from "./mesh";

export type Pose = {
  x: number;
  z: number;
  heading: number;
  altitude: number;
  bank: number;
  pitch?: number;
};

export type Motion = ReadonlyMap<number, { sample(seconds: number): Pose }>;

/** Where a free flyer takes over, and how far, low and high its eye may go. */
export type Airspace = {
  start: XYZ;
  toward: XYZ;
  radius: number;
  floor(x: number, z: number): number;
  ceiling: number;
  /** Whether a craft here would be inside something. It slides along what it meets. */
  solid?(x: number, y: number, z: number): boolean;
};

export type Activity = {
  readonly hint: string;
  readonly instructions: string;
  camera: FixedCamera;
  aim(x: number, y: number): void;
  release(): void;
  advance(dt: number, reduced: boolean): boolean;
  draw(m: Mesh): void;
  status(): string;
};

type Entry = { kind: "pilot"; body: number; landing: number } | { kind: "activity"; create: () => Activity };
type Interaction =
  | { reverseLabel: string; reverseIcon: string; firstPerson?: never }
  | { firstPerson?: Entry; reverseLabel?: never; reverseIcon?: never };

type Helm = { color: string; cruise: number; cockpit: (mesh: Mesh) => void };
/** Keeps to the body's own path, and returns to it when the pilot lets go. */
export type Route = Helm & {
  kind: "bike" | "plane";
  height: number;
  period: number;
  /** How low and high a pilot may take it. Without them it keeps to the ground. */
  altitudes?: readonly [low: number, high: number];
  phaseAt(x: number, z: number): number;
};
/** Goes only where the pilot takes it. */
export type Flyer = Helm & { kind: "skiff"; airspace: Airspace };
/** The same, sat in an interior of its own. */
export type Car = Omit<Helm, "cockpit"> & { kind: "car"; airspace: Airspace; interior: Interior };

/** What of the picture being drawn an interior needs to know. */
export type Outlook = {
  /** Scale and offset from a slope to the screen, as in the scene's own shaders. */
  readonly frame: readonly [fx: number, fy: number, x: number, y: number];
  readonly width: number;
  readonly height: number;
  readonly seconds: number;
  /** The last finished picture, and the matrix that places a point of the world in it. */
  readonly past?: WebGLTexture;
  readonly seen?: readonly number[];
  readonly light?: BakedLight;
  readonly street?: BakedLight;
  /** What lies behind the car, for its mirrors, and the matrix that places a direction in it. */
  readonly behind?: { readonly map: WebGLTexture; readonly seen: Float32Array };
};

/** An interior on the graphics chip. It lies in the nearer half of the depth range, so nothing behind it is ever shaded. */
export type Cabin = {
  /** Undefined until its shaders are linked and warm, and false if they will not link. */
  ready(): boolean | undefined;
  /**
   * Draws nothing with one more of its programs. A chip builds a program fully only when it first draws, which
   * would hold the picture up for a second if all of them did at once. In a hurry it leaves less time between them.
   */
  warm(view: Outlook, hurry: boolean): void;
  /** Gathers the light around the car. Leaves another framebuffer bound. */
  gather(car: Seated, view: Outlook): void;
  draw(car: Seated, view: Outlook): void;
  /** Rain and figures on the windscreen, over what lies beyond it. */
  glaze(car: Seated, view: Outlook): void;
  dispose(): void;
};

/** How the driver sits in the car: the head in metres in the car's own left, up and forward, and both their directions. */
export type Seated = {
  readonly head: Float32Array;
  readonly sight: Float32Array;
  readonly frame: Float32Array;
  readonly eye: Float32Array;
  readonly running: number;
  readonly instruments: Readonly<Record<"kmh" | "metres" | "heading" | "bank" | "pitch" | "steer" | "boost" | "rpm" | "gear" | "throttle" | "brake", number>> & { /** How far the charm on the mirror swings out to the side and forward. */ readonly swing: readonly number[] };
};

export interface Interior {
  /** The driver's eyes, in metres left, up and forward of the ground under the middle of the car. */
  readonly seat: XYZ;
  /** How far up they look when they look ahead. */
  readonly gaze: number;
  /** `facing` runs from the wheel toward the driver. */
  readonly wheel: { readonly at: XYZ; readonly facing: XYZ; readonly radius: number };
}

export type RigidBody = {
  /** Stationary mount with small rotations. Bake its shadow once from pose(0). */
  shadowAtRest?: boolean;
  pilot?: Route | Flyer | Car;
  build(mesh: Mesh): void;
  pose(seconds: number, action?: number): Pose;
};

/** Square material maps drawn once by a fragment shader when a world loads, into the layers of one texture. */
export interface Finishes {
  readonly size: number;
  readonly layers: number;
  /** Reads `uniform int layer` and `uniform float size`. */
  readonly fragment: string;
}

/**
 * Shaders for one set. A graphics chip runs a long shader slowly even where most of it is skipped, so materials
 * with a lot of code of their own get a program of their own.
 */
export interface Shading {
  /** Shades every material no family claims. */
  readonly fragment: string;
  /**
   * Drawn after the rest, in this order. One that is `moving` is drawn again each frame while the camera rests. One that
   * is `ground` is left out of the mirror pass, where it would hide all that it ought to reflect.
   */
  readonly families?: readonly { readonly materials: readonly number[]; readonly fragment: string; readonly moving?: boolean; readonly ground?: boolean }[];
  /** Shades every material in the mirror pass, where `mirror` is true. Without it `fragment` does. */
  readonly mirrored?: string;
}

/** GLSL hooks share world coordinates, shadow samplers and the supersampled color buffer. */
export interface ArtDirection extends Shading {
  /** Holds `background` when `fragment` does not. */
  readonly sky?: string;
  /** Shades the finer set and everything that moves in it, once it is drawn. */
  readonly closeup?: Shading;
  readonly post: string;
  readonly shadows?: boolean;
  /** Horizontal offset toward the sun per unit of elevation. */
  readonly sun?: readonly [number, number];
  /** Use a depth pass for opaque models with expensive shading and substantial overlap. */
  readonly prepass?: boolean;
  /** Lay the default table under the model. The fragment shades it below y = -1.305. */
  readonly table?: boolean;
  readonly blendAnimation?: boolean;
  /** RG8 visibility atlas. The world maps its own surface coordinates into it. */
  readonly lightMap?: { width: number; height: number; pixels: string };
  /** Bound to `uniform sampler2DArray finishes`, which the fragment declares. */
  readonly finishes?: Finishes;
  /** Mirror the static set across y=0, in an image this many times smaller than the picture. */
  readonly reflection?: number;
  /** Keep ever softer copies of that image too, for surfaces too rough to show it sharp. */
  readonly softReflection?: boolean;
  /** Blend every picture into the last one, for smooth edges and soft shade where surfaces meet. */
  readonly steady?: boolean;
}

/** Y is up. The model sits at y=0, within a 40.5 × 37.5 view at the default scale. */
export interface Diorama {
  readonly name: string;
  readonly tint?: `#${string}`;
  readonly art?: ArtDirection;
  readonly light?: BakedLight;
  readonly walk?: Walkway;
  /** A timed gesture or reversible transition, shared by the control and an object in the model. */
  readonly action?: Interaction & {
    label: string;
    icon: string;
    target: readonly [x: number, y: number, z: number];
    radius: number;
    duration: number;
    /** A second target painted on a world’s orthographic backdrop. */
    backdrop?: (progress: number) => readonly [x: number, y: number, radius: number];
  };
  /** Painted after opaque scenery, in author order. */
  glass?(mesh: Mesh): void;
  /** Optional preallocation hint. The mesh grows automatically if necessary. */
  readonly triangles?: number;
  /** Emissive scenes supply their own radiance and skip both daylight shadow maps. */
  readonly lighting?: "daylight" | "emissive";
  readonly camera: {
    yaw: number;
    tilt: number;
    centerY: number;
    centerDepth: number;
    /** Vertical offset of the sharp band, as a fraction of frame height. */
    focus: number;
    frame?: readonly [width: number, height: number];
    /** How many times wider the set is than a tabletop one. */
    reach?: number;
    /** How far a tap zooms in. */
    closer?: number;
    /** The tilt-shift blur's share of its usual strength. Less of it makes a set look larger. */
    softness?: number;
  };
  /** Finer geometry inside the set, with its own light, drawn in first person and when zoomed in. */
  readonly closeup?: {
    build(mesh: Mesh): void;
    readonly light: BakedLight;
    /** What is too small to matter in a reflection or to hide much behind it, so it is drawn once and not three times. */
    details?(mesh: Mesh): void;
    /** Parts that stay put while their shader moves them, such as water and screens, then clear ones. */
    live?(mesh: Mesh): void;
    /** The part of `mist` that stays put. */
    haze?(mesh: Mesh): void;
  };
  /** Baked into the static geometry and shadow maps once on entry. */
  build(mesh: Mesh): void;
  /** Rigid meshes share the scenery buffer and move by transform alone. */
  readonly bodies?: readonly RigidBody[];
  /** Only moving parts go into this scratch buffer. Time pauses offscreen. */
  animate?(mesh: Mesh, seconds: number, action?: number, view?: AnimationView): void;
  /** Translucent particles test against the scene without occluding one another. */
  mist?(mesh: Mesh, seconds: number, action: number, sight?: Sight): void;
  /** Additive light geometry, depth tested against the opaque pass. */
  trails?(mesh: Mesh, seconds: number, hidden?: number, action?: number, paths?: Motion): void;
}

export function actionClock(scene: Diorama) {
  let value = 0;
  let to = 0;
  return {
    get value() {
      return value;
    },
    get active() {
      return value !== to;
    },
    trigger(reduced: boolean) {
      if (!scene.action) return false;
      if (scene.action.reverseLabel) {
        to = 1 - to;
        if (reduced) value = to;
      } else if (reduced) {
        value = to = value ? 0 : 0.45;
      } else if (value === to) {
        value = 0;
        to = 1;
      }
      return to === 1;
    },
    land(reduced: boolean) {
      const entry = scene.action?.firstPerson;
      if (entry?.kind !== "pilot") return;
      value = reduced ? 0 : entry.landing;
      to = reduced ? 0 : 1;
    },
    advance(dt: number, reduced: boolean) {
      if (value === to || !scene.action) return;
      const delta = reduced ? 1 : dt / scene.action.duration;
      value = Math.abs(to - value) <= delta ? to : value + Math.sign(to - value) * delta;
      if (value === 1 && !scene.action.reverseLabel) value = to = 0;
    },
  };
}

/** Which way the camera faces, where it stands in first person, how wide a pixel is at the model, whether the finer set is drawn, and which body is being flown. */
export type Sight = { yaw: number; eye?: ArrayLike<number>; pixel?: number; close?: boolean; driver?: number };

/** What the picture is drawn from. A `pilot` looks out from a body, at `inside`. */
export type AnimationView = { pilot?: boolean; zoom?: number; inside?: Pick<FixedCamera, "eye" | "basis">; activity?: Pick<Activity, "draw"> };
export type Camera = {
  footer?: number;
  activity?: Activity;
  inside?: FixedCamera;
  yaw: number;
  tilt: number;
  zoom: number;
  x: number;
  y: number;
};

/** Past this zoom, and in first person, a world's finer set is drawn. */
export const CLOSE = 1.6;

export function openingView(scene: Diorama): Camera {
  const { yaw, tilt } = scene.camera;
  return { yaw, tilt, zoom: 1, x: 0, y: 0 };
}

export function viewScale(width: number, height: number, scene?: Diorama) {
  const frame = scene?.camera.frame;
  return Math.min(width / (frame?.[0] ?? 40.5), height / (frame?.[1] ?? 37.5));
}

// A column stores two elevations, irrespective of how many triangles occupy it.
// Project their outer corners to keep a steep orbit inside the frame.
export function framing(vertices: Float32Array) {
  const columns = new Map<number, Map<number, [number, number]>>();
  for (let i = 0; i < vertices.length; i += STRIDE) {
    const x = Math.floor(vertices[i]!),
      y = vertices[i + 1]!,
      z = Math.floor(vertices[i + 2]!);
    let row = columns.get(x);
    if (!row) columns.set(x, (row = new Map()));
    const limits = row.get(z);
    if (limits) {
      limits[0] = Math.min(limits[0], y);
      limits[1] = Math.max(limits[1], y);
    } else row.set(z, [y, y]);
  }
  const cells: number[] = [];
  for (const [x, row] of columns) {
    for (const [z, [low, high]] of row) cells.push(x + 0.5, z + 0.5, low, high);
  }
  return (view: Camera, scene: Diorama) => {
    const { centerY, centerDepth } = scene.camera;
    const c = Math.cos(view.tilt),
      s = Math.sin(view.tilt);
    const dx = Math.sin(view.yaw) * s,
      dz = Math.cos(view.yaw) * s;
    let half = 0;
    for (let i = 0; i < cells.length; i += 4) {
      const base = cells[i]! * dx + cells[i + 1]! * dz + centerY * c - centerDepth * s;
      half = Math.max(half, base - cells[i + 2]! * c, cells[i + 3]! * c - base);
    }
    return 2 * half + Math.abs(dx) + Math.abs(dz) + 1.1;
  };
}
