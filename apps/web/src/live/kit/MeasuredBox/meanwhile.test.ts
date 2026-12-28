import { expect, test } from "bun:test";
import { meanwhile } from "./meanwhile";

function* counting(steps: number, done: () => void): Generator<undefined, void, undefined> {
  for (let i = 0; i < steps; i++) yield;
  done();
}

function* built<T>(steps: number, value: T | null): Generator<undefined, T | null, undefined> {
  for (let i = 0; i < steps; i++) yield;
  return value;
}

function finish<T>(work: Generator<undefined, T, undefined>): { value: T; frames: number } {
  let frames = 0;
  let next = work.next();
  while (!next.done) {
    frames++;
    next = work.next();
  }
  return { value: next.value, frames };
}

test("it waits for both, whichever is longer", () => {
  let grown = false;
  expect(finish(meanwhile(built(4, "painter"), counting(500, () => (grown = true)))).value).toBe("painter");
  expect(grown).toBe(true);
  expect(finish(meanwhile(built(30, "painter"), counting(1, () => {}))).frames).toBeGreaterThanOrEqual(30);
});

test("where nothing can be drawn, the other work stops", () => {
  let grown = false;
  expect(finish(meanwhile(built(0, null), counting(5, () => (grown = true)))).value).toBeNull();
  expect(grown).toBe(false);
});
