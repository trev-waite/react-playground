import type { Diorama } from "./scene";
import { town } from "./town";

/** A world that downloads only when someone picks it, or points at its name first. */
type LazyWorld = { readonly name: string; load(): Promise<Diorama> };
export type World = Diorama | LazyWorld;

export const openWorld = (world: World) => ("load" in world ? world.load() : Promise.resolve(world));

/** Meridian ships with the card. Each other world, with its models and baked light, is a chunk of its own. */
export const worlds: readonly [Diorama, ...World[]] = [
  town,
  { name: "The Reach", load: () => import("./reach").then(module => module.reach) },
  { name: "Halftone", load: () => import("./halftone").then(module => module.halftone) },
  { name: "Survey", load: () => import("./survey").then(module => module.survey) },
  { name: "Onsen", load: () => import("./onsen").then(module => module.onsen) },
  { name: "Solstice", load: () => import("./solstice").then(module => module.solstice) },
  { name: "Noël Cay", load: () => import("./cay").then(module => module.cay) },
  { name: "Nightshift", load: () => import("./nightshift").then(module => module.nightshift) },
];
