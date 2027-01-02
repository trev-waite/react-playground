export const materials = {
  concrete: 0, brick: 1, street: 2, pane: 3, neon: 4, steel: 5, plating: 6, paving: 7, cloth: 8,
  paint: 9, glass: 10, paper: 11, screen: 12, rain: 13, steam: 14, lamp: 15, rubber: 16, flats: 17, vinyl: 18,
  offices: 19, advert: 20, water: 21, holo: 22, spark: 23,
  lacquer: 24, carbon: 25, tint: 26, beam: 27,
} as const;

/** How strongly each glowing material lights what is round it. Tubes are so thin that they need to shine far harder than they look. */
export const radiance: Readonly<Record<number, number>> = {
  [materials.pane]: 0.95, [materials.neon]: 12, [materials.paper]: 4, [materials.screen]: 2.6, [materials.lamp]: 11,
  [materials.flats]: 0.16, [materials.offices]: 0.55, [materials.advert]: 1.3,
};
/** The bake stores the square root of light over this, so dim corners keep their steps. */
export const GLOW = 3;
