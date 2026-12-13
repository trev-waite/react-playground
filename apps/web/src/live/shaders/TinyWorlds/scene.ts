import type { Interior, RoomCamera } from "./interior";
import { STRIDE, type Mesh } from "./mesh";

export type Pose = {
  x: number;
  z: number;
  heading: number;
  altitude: number;
  bank: number;
  pitch?: number;
};

export type Motion = ReadonlyMap<number, { sample(seconds: number): Pose }>;

export type RigidBody = {
  /** Stationary mount with small rotations. Bake its shadow once from pose(0). */
  shadowAtRest?: boolean;
  pilot?: {
    kind: "bike" | "plane";
    height: number;
    color: string;
    cruise: number;
    period: number;
    phaseAt(x: number, z: number): number;
    cockpit: (mesh: Mesh) => void;
  };
  build(mesh: Mesh): void;
  pose(seconds: number, action?: number): Pose;
};

/** GLSL hooks share world coordinates, shadow samplers and the supersampled color buffer. */
export interface ArtDirection {
  /** Defines background(vec2) and surface(vec3 normal, int material). */
  readonly fragment: string;
  /** Defines finish(vec2 uv, vec3 color) after the miniature lens. */
  readonly post: string;
  readonly shadows?: boolean;
  readonly blendAnimation?: boolean;
  /** Mirror the static set across y=0. */
  readonly reflection?: boolean;
}

/** Y is up. The model sits at y=0, within a 40.5 × 37.5 view at the default scale. */
export interface Diorama {
  readonly name: string;
  readonly art?: ArtDirection;
  readonly interior?: Interior;
  /** A timed gesture or reversible transition, shared by the control and an object in the model. */
  readonly action?: {
    label: string;
    icon: string;
    reverseLabel?: string;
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
  readonly textureStrength?: number;
  readonly camera: {
    yaw: number;
    tilt: number;
    centerY: number;
    centerDepth: number;
    /** Vertical offset of the sharp band, as a fraction of frame height. */
    focus: number;
    frame?: readonly [width: number, height: number];
  };
  /** Baked into the static geometry and shadow maps once on entry. */
  build(mesh: Mesh): void;
  /** Rigid meshes share the scenery buffer and move by transform alone. */
  readonly bodies?: readonly RigidBody[];
  /** Only moving parts go into this scratch buffer. Time pauses offscreen. */
  animate?(mesh: Mesh, seconds: number, action?: number): void;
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
    advance(dt: number, reduced: boolean) {
      if (value === to || !scene.action) return;
      const delta = reduced ? 1 : dt / scene.action.duration;
      value = Math.abs(to - value) <= delta ? to : value + Math.sign(to - value) * delta;
      if (value === 1 && !scene.action.reverseLabel) value = to = 0;
    },
  };
}

export type Camera = { inside?: RoomCamera; yaw: number; tilt: number; zoom: number; x: number; y: number };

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
