const FREQUENCY = 19;
const REST_DISTANCE = 1e-4;
const REST_SPEED = 2e-3;

export type Glide = { from: number; to: number; velocity: number };

type GlideSample = { value: number; velocity: number; done: boolean };

export function sampleGlide({ from, to, velocity }: Glide, seconds: number): GlideSample {
  const offset = from - to;
  const term = velocity + FREQUENCY * offset;
  const decay = Math.exp(-FREQUENCY * seconds);
  const distance = (offset + term * seconds) * decay;
  const speed = (velocity - FREQUENCY * term * seconds) * decay;
  const done = Math.abs(distance) < REST_DISTANCE && Math.abs(speed) < REST_SPEED;
  return { value: done ? to : to + distance, velocity: done ? 0 : speed, done };
}
