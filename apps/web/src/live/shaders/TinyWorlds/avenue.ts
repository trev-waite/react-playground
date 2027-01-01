/** The road past the block that can be walked, curb to curb, two metres to the unit: a bay to park in, then a lane each way. */
export const avenue = { near: 2.2, bay: 3.5, middle: 5, far: 6.6 } as const;
/** How far the pavement stands above the road. */
export const curb = 0.08;
/** The wider streets that cross the city, by where their middles run, and half the gap between their curbs. */
export const crossings = { x: [-75, -30, 30, 80], z: [-45, -95], half: 4.5 } as const;
