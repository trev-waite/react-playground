import type { Batch } from "./batch";
import { carBox, fieldRide, solveCarField, velocityRange } from "./carField";
import { volumeFlow } from "./volumeFlow";

/** The airflow solves heavy enough to leave the page, by name. */
const solves = {
  body: (parts: Batch[]) => solveCarField(parts, fieldRide, carBox, velocityRange),
  volume: volumeFlow,
};

type Solves = typeof solves;
export type SolveName = keyof Solves;
export type SolveInput<Name extends SolveName> = Parameters<Solves[Name]>;
export type Solved<Name extends SolveName> = ReturnType<Solves[Name]> extends Generator<void, infer Result, unknown> ? Result : never;
export type SolveRequest = { [Name in SolveName]: { name: Name; input: SolveInput<Name> } }[SolveName];

/** Starts the solve a request names. */
export function begin(request: SolveRequest) {
  return request.name === "body" ? solves.body(...request.input) : solves.volume(...request.input);
}
