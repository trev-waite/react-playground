import { wheelbase } from "./aeroPlatform";

// frontRide is the clearance the front wing sees once the car pitches.
export type Setup = { frontOpening?: number; ride: number; opening: number; speed: number; frontRide?: number };

// Static ride is set so the floor works near its peak once loaded at speed.
export const baseline: Setup = { frontOpening: 0, ride: 55, opening: 0, speed: 240 };
/** km/h, the fastest the car is shown at. */
export const topSpeed = 340;

// Metres, rear axle at x=0, positive x downstream. The two flaps share a hinge line.
export const frontAxle = -wheelbase;

/** The diffuser's throat, where the floor reads its clearance. */
export const throatX = -0.6;

/** Pressure coefficient in the separated air behind steep bodywork, an estimate. */
export const basePressure = -0.14;

/** kg/m³, at sea level and 15 °C. */
export const airDensity = 1.225;
